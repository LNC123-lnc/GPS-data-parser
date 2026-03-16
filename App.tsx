import React, { useState, useMemo, useRef, useEffect } from 'react';
import { UploadCloud, FileText, Download, Settings, Trash2, Map as MapIcon, Table as TableIcon, ChevronDown, ChevronUp, Calendar } from 'lucide-react';
import { FixedSizeList as List } from 'react-window';
import AutoSizer from 'react-virtualized-auto-sizer';
import { parseGPSData, parseExcelFile, parseTextFile } from './utils/parser';
import { generateKML, generateCSV } from './utils/exporter';
import { StatsCards } from './components/StatsCards';
import { MapViewer } from './components/MapViewer';
import { GPSPoint, GPSStats } from './types';

const SAMPLE_DATA = `IMEI	Message	Type	Time
861076082261510	Header(+RPT:) Latitude(31.813734) Longitude(119.98702) Altitude(87) Speed(0) UTC Time(20260109065951) Positioning Point Type(03)	Receive	2026-01-09
$GPGGA,092750.000,5321.6802,N,00630.3372,W,1,8,1.03,61.7,M,55.2,M,,*76
$GPRMC,092751.000,A,5321.6802,N,00630.3371,W,0.02,31.66,280511,,,A*43
$GNGGA,071722.000,3148.8242,N,11959.2212,E,1,12,0.8,45.0,M,0.0,M,,*47`;

// Helper: Calculate distance between two lat/lng points in meters
const getDistanceMeters = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const R = 6371e3; // metres
  const φ1 = lat1 * Math.PI/180;
  const φ2 = lat2 * Math.PI/180;
  const Δφ = (lat2-lat1) * Math.PI/180;
  const Δλ = (lon2-lon1) * Math.PI/180;

  const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
          Math.cos(φ1) * Math.cos(φ2) *
          Math.sin(Δλ/2) * Math.sin(Δλ/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

  return R * c;
};

// Helper: Interpolate points along a path
const interpolatePointsOnPath = (path: {lat: number, lng: number}[], targetCount: number) => {
    if (path.length < 2 || targetCount < 2) return path;

    // 1. Calculate total length and segment lengths
    let totalLength = 0;
    const segmentLengths: number[] = [];
    for (let i = 0; i < path.length - 1; i++) {
        const dist = getDistanceMeters(path[i].lat, path[i].lng, path[i+1].lat, path[i+1].lng);
        segmentLengths.push(dist);
        totalLength += dist;
    }

    const newPoints: {lat: number, lng: number}[] = [];
    const step = totalLength / (targetCount - 1);

    // First point is always start
    newPoints.push(path[0]);

    let currentSegmentIndex = 0;
    let distanceCoveredInSegment = 0;

    // Generate intermediate points
    for (let i = 1; i < targetCount - 1; i++) {
        const targetDistance = i * step;
        
        // Find which segment this distance falls into
        let accumulatedDist = 0;
        // Optimization: continue from last known segment if possible
        for(let j=0; j < segmentLengths.length; j++) {
            if (accumulatedDist + segmentLengths[j] >= targetDistance) {
                currentSegmentIndex = j;
                distanceCoveredInSegment = targetDistance - accumulatedDist;
                break;
            }
            accumulatedDist += segmentLengths[j];
        }

        // Interpolate within segment
        const p1 = path[currentSegmentIndex];
        const p2 = path[currentSegmentIndex + 1];
        const segLen = segmentLengths[currentSegmentIndex];
        
        if (segLen === 0) {
            newPoints.push(p1);
        } else {
            const ratio = distanceCoveredInSegment / segLen;
            const newLat = p1.lat + (p2.lat - p1.lat) * ratio;
            const newLng = p1.lng + (p2.lng - p1.lng) * ratio;
            newPoints.push({ lat: newLat, lng: newLng });
        }
    }

    // Last point is always end
    newPoints.push(path[path.length - 1]);
    
    return newPoints;
};


const App: React.FC = () => {
  const [inputText, setInputText] = useState('');
  const rawContentRef = useRef<string>(''); // Store full content here to avoid rendering large strings

  const [gpsPoints, setGpsPoints] = useState<GPSPoint[]>([]);
  const [duplicateGroups, setDuplicateGroups] = useState<Map<string, string>>(new Map());
  const [isLoading, setIsLoading] = useState(false);
  const [parsingProgress, setParsingProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState<{type: 'success'|'error'|'info', text: string} | null>(null);
  const [availableColumns, setAvailableColumns] = useState<string[]>([]);
  const [selectedColumns, setSelectedColumns] = useState<Set<string>>(new Set());
  const [showColumnSelector, setShowColumnSelector] = useState(false);
  const [isInputCollapsed, setIsInputCollapsed] = useState(false);
  
  // Navigation Tab State
  const [activeTab, setActiveTab] = useState<'data' | 'map'>('data');
  const [selectedDate, setSelectedDate] = useState<string>('all');

  // Refs for scrolling sync
  const headerRef = useRef<HTMLDivElement>(null);
  const listOuterRef = useRef<HTMLElement>(null);

  // Extract unique dates from points
  const availableDates = useMemo(() => {
    const dates = new Set<string>();
    gpsPoints.forEach(p => {
        // Assume timestamp starts with YYYY-MM-DD
        if (p.timestamp && p.timestamp.length >= 10) {
            dates.add(p.timestamp.substring(0, 10));
        }
    });
    return Array.from(dates).sort();
  }, [gpsPoints]);

  // Filter points based on selected date
  const filteredPoints = useMemo(() => {
      if (selectedDate === 'all') return gpsPoints;
      return gpsPoints.filter(p => p.timestamp.startsWith(selectedDate));
  }, [gpsPoints, selectedDate]);

  // Computed Stats based on FILTERED points
  const stats: GPSStats | null = useMemo(() => {
    if (filteredPoints.length === 0) return null;
    const alts = filteredPoints.map(p => p.altitude);
    const times = filteredPoints.map(p => p.timestamp).sort();
    return {
      total: filteredPoints.length,
      duplicates: filteredPoints.filter(p => p.isDuplicate).length,
      minAlt: Math.min(...alts),
      maxAlt: Math.max(...alts),
      timeStart: times[0] || '-',
      timeEnd: times[times.length - 1] || '-'
    };
  }, [filteredPoints]);

  const updateInputContent = (text: string) => {
    rawContentRef.current = text;
    // Truncate for display if too large (>500KB) to prevent textarea lag
    if (text.length > 500000) {
        setInputText(text.slice(0, 500000) + '\n... [Content truncated for performance. Full data loaded in memory] ...');
    } else {
        setInputText(text);
    }
  };

  const handleParse = async () => {
    const contentToParse = rawContentRef.current || inputText;
    
    if (!contentToParse.trim()) {
      setStatusMsg({ type: 'error', text: 'Please enter data or upload a file first.' });
      return;
    }

    setIsLoading(true);
    setParsingProgress(0);
    setStatusMsg(null);

    try {
      // Use async parser with progress callback
      const result = await parseGPSData(contentToParse, (progress) => {
          setParsingProgress(progress);
      });
      
      if (result.points.length === 0) {
          setStatusMsg({ type: 'error', text: 'No valid GPS data found in input.' });
          setIsLoading(false);
          return;
      }

      setGpsPoints(result.points);
      setDuplicateGroups(result.groups);
      
      // Reset date selection
      setSelectedDate('all');
      
      // Extract columns
      const cols = new Set<string>(['index', 'latitude', 'longitude', 'altitude', 'timestamp', 'speed', 'positioningType', 'gpsSat', 'isDuplicate']);
      result.points.forEach(p => Object.keys(p.allAttributes).forEach(k => cols.add(k)));
      const colArray = Array.from(cols);
      setAvailableColumns(colArray);
      setSelectedColumns(new Set(colArray.slice(0, 9))); // Select first few by default

      setStatusMsg({ type: 'success', text: `Successfully parsed ${result.points.length} points.` });
      setActiveTab('map'); // Auto switch to map
      setIsInputCollapsed(true); // Auto collapse input to show map better
    } catch (e) {
      setStatusMsg({ type: 'error', text: 'Parsing failed.' });
      console.error(e);
    } finally {
      setIsLoading(false);
      setParsingProgress(0);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsLoading(true);
    try {
      let text = '';
      if (file.name.endsWith('.xlsx')) {
        text = await parseExcelFile(file);
      } else {
        text = await parseTextFile(file);
      }
      updateInputContent(text);
      setStatusMsg({ type: 'info', text: 'File loaded. Click "Parse Data" to process.' });
    } catch (err) {
      setStatusMsg({ type: 'error', text: 'Failed to read file.' });
    } finally {
      setIsLoading(false);
    }
  };

  const handleManualAdd = (lat: number, lng: number) => {
    const newPoint: GPSPoint = {
        index: gpsPoints.length + 1,
        latitude: lat,
        longitude: lng,
        altitude: 0,
        speed: 0,
        motionState: 'Manual',
        gpsSat: 0,
        bdsSat: 0,
        timestamp: new Date().toLocaleString('sv').replace(' ', ' '), // Try to match YYYY-MM-DD format roughly
        isDuplicate: false,
        positioningType: 'Manual',
        description: 'Manual',
        allAttributes: {},
        isChecked: true,
        isGroupEven: false 
    };
    // Recalculate grouping for the new point (simplistic)
    const prev = gpsPoints[gpsPoints.length - 1];
    if (prev) {
        const changed = prev.latitude !== lat || prev.longitude !== lng;
        newPoint.isGroupEven = changed ? !prev.isGroupEven : prev.isGroupEven;
    }

    setGpsPoints(prevPoints => [...prevPoints, newPoint]);
    setStatusMsg({ type: 'success', text: 'Added manual point (Check "All Dates" if not visible).' });
  };

  const handleSnapToRoute = (path: {lat: number, lng: number}[], startIndex: number, endIndex: number) => {
    if (startIndex >= endIndex) {
        setStatusMsg({ type: 'error', text: 'Start index must be less than end index.' });
        return;
    }

    const startArrIdx = gpsPoints.findIndex(p => p.index === startIndex);
    const endArrIdx = gpsPoints.findIndex(p => p.index === endIndex);

    if (startArrIdx === -1 || endArrIdx === -1) {
        setStatusMsg({ type: 'error', text: `Points ${startIndex} or ${endIndex} not found.` });
        return;
    }
    
    if (startArrIdx > endArrIdx) {
        setStatusMsg({ type: 'error', text: 'Start point found after end point in list.' });
        return;
    }

    const pointsToModifyCount = endArrIdx - startArrIdx + 1;
    
    // Calculate new coordinates
    const newCoords = interpolatePointsOnPath(path, pointsToModifyCount);

    // Update state
    const updatedPoints = [...gpsPoints];
    
    // Define the cycle of types to apply to snapped points
    const typeCycle = ['00', '04', '05'];

    for (let i = 0; i < pointsToModifyCount; i++) {
        const pointIdx = startArrIdx + i;
        const newType = typeCycle[i % typeCycle.length];
        
        updatedPoints[pointIdx] = {
            ...updatedPoints[pointIdx],
            latitude: Number(newCoords[i].lat.toFixed(6)),
            longitude: Number(newCoords[i].lng.toFixed(6)),
            description: `Snapped to route (Type ${newType})`,
            isDuplicate: false,
            positioningType: 'Snapped',
            allAttributes: {
                ...updatedPoints[pointIdx].allAttributes,
                'Positioning Point Type': newType
            }
        };
    }

    setGpsPoints(updatedPoints);
    setStatusMsg({ type: 'success', text: `Snapped ${pointsToModifyCount} points to manual route with varied types.` });
  };

  const toggleColumn = (col: string) => {
      const next = new Set(selectedColumns);
      if (next.has(col)) next.delete(col);
      else next.add(col);
      setSelectedColumns(next);
  };

  // Sync scroll of header with list
  useEffect(() => {
    const listEl = listOuterRef.current;
    if (!listEl) return;

    const handleScroll = () => {
        if (headerRef.current) {
            headerRef.current.scrollLeft = listEl.scrollLeft;
        }
    };
    
    listEl.addEventListener('scroll', handleScroll);
    return () => listEl.removeEventListener('scroll', handleScroll);
  }, [activeTab, selectedColumns]);

  // Virtual Row Component using FILTERED points
  const Row = ({ index, style }: { index: number, style: React.CSSProperties }) => {
    const point = filteredPoints[index]; 
    if (!point) return null;
    
    const rowBg = point.isGroupEven ? 'bg-white' : 'bg-blue-50';
    const columns = Array.from(selectedColumns);

    return (
        <div 
            style={{ 
                ...style,
                display: 'grid',
                // Define grid columns directly inline to ensure alignment
                gridTemplateColumns: `repeat(${columns.length}, minmax(140px, 1fr))`
            }}
            className={`border-b border-slate-100 hover:bg-blue-200 transition-colors ${rowBg}`}
        >
            {columns.map((col: string) => {
                let content: React.ReactNode = null;
                
                if (col === 'isDuplicate') {
                    content = point.isDuplicate ? 
                        <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-xs font-bold border border-red-200">Yes</span> : 
                        <span className="text-slate-400">-</span>;
                } else {
                     const rawVal = (point.allAttributes as any)[col] || (point as any)[col];
                     // Defensive rendering to prevent Objects/Arrays from crashing React
                     if (typeof rawVal === 'object' && rawVal !== null) {
                        content = JSON.stringify(rawVal);
                     } else {
                        content = rawVal;
                     }
                }

                return (
                    <div key={`${index}-${col}`} className="p-2 whitespace-nowrap text-slate-700 font-mono text-xs overflow-hidden text-ellipsis border-r border-slate-100 flex items-center">
                        {content}
                    </div>
                );
            })}
        </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 font-sans pb-20">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="bg-blue-600 p-2 rounded-lg text-white">
                <MapIcon size={20} />
            </div>
            <h1 className="text-xl font-bold bg-gradient-to-r from-blue-700 to-blue-500 bg-clip-text text-transparent">
              GPS Parser
            </h1>
          </div>
          <div className="text-sm text-slate-500">v2.7.0</div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8 space-y-6">
        
        {/* TOP: Input Section */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden relative">
             {isLoading && parsingProgress > 0 && parsingProgress < 100 && (
                 <div className="absolute top-0 left-0 w-full h-1 bg-slate-100 z-50">
                     <div className="h-full bg-blue-500 transition-all duration-300" style={{ width: `${parsingProgress}%` }} />
                 </div>
             )}

            <div 
                className="p-4 border-b border-slate-100 bg-slate-50 flex justify-between items-center cursor-pointer hover:bg-slate-100 transition-colors"
                onClick={() => setIsInputCollapsed(!isInputCollapsed)}
            >
                <h2 className="font-semibold flex items-center gap-2 text-slate-700">
                    <UploadCloud size={18} className="text-blue-500"/> Data Input 
                    {gpsPoints.length > 0 && <span className="text-xs font-normal text-slate-400 ml-2">({gpsPoints.length} total points)</span>}
                </h2>
                {isInputCollapsed ? <ChevronDown size={20} className="text-slate-400"/> : <ChevronUp size={20} className="text-slate-400"/>}
            </div>
            
            {!isInputCollapsed && (
                <div className="p-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-4">
                             <label className="block border-2 border-dashed border-slate-300 rounded-lg h-32 flex flex-col items-center justify-center cursor-pointer hover:bg-blue-50 hover:border-blue-400 transition-colors group">
                                <input type="file" className="hidden" accept=".csv,.txt,.xlsx" onChange={handleFileUpload} />
                                <FileText className="text-slate-400 group-hover:text-blue-500 mb-2" size={24} />
                                <span className="text-sm font-medium text-slate-600 group-hover:text-blue-600">Upload Excel/CSV/Text</span>
                            </label>
                            
                            <div className="flex gap-2">
                                <button 
                                    onClick={handleParse}
                                    disabled={isLoading}
                                    className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-2 rounded-lg font-medium transition-colors shadow-sm disabled:opacity-50 flex justify-center items-center gap-2"
                                >
                                    {isLoading ? (
                                        <div className="flex items-center gap-2">
                                            <span className="animate-spin text-lg">⟳</span>
                                            <span>{parsingProgress > 0 ? `Parsing ${parsingProgress}%` : 'Processing...'}</span>
                                        </div>
                                    ) : 'Parse Data'}
                                </button>
                                <button 
                                     onClick={() => updateInputContent(SAMPLE_DATA)}
                                     className="px-4 py-2 border border-slate-200 rounded-lg hover:bg-slate-100 text-slate-600 text-sm font-medium"
                                >
                                    Sample
                                </button>
                                <button 
                                     onClick={() => { updateInputContent(''); setGpsPoints([]); setStatusMsg(null); }}
                                     className="px-3 py-2 border border-red-100 text-red-500 rounded-lg hover:bg-red-50"
                                >
                                    <Trash2 size={18} />
                                </button>
                            </div>

                             {statusMsg && (
                                <div className={`p-3 rounded-lg text-sm flex items-center gap-2 ${
                                    statusMsg.type === 'error' ? 'bg-red-50 text-red-700 border border-red-100' : 
                                    statusMsg.type === 'success' ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' :
                                    'bg-blue-50 text-blue-700 border border-blue-100'
                                }`}>
                                    {statusMsg.type === 'success' && '✓'}
                                    {statusMsg.type === 'error' && '✕'}
                                    {statusMsg.text}
                                </div>
                            )}
                        </div>
                        
                        <textarea
                            className="w-full h-full min-h-[160px] p-3 text-xs font-mono border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none resize-none bg-slate-50"
                            placeholder="Paste raw data here..."
                            value={inputText}
                            onChange={(e) => {
                                setInputText(e.target.value);
                                rawContentRef.current = e.target.value;
                            }}
                        />
                    </div>
                </div>
            )}
        </div>

        {/* Stats Section (Based on filtered data) */}
        <StatsCards stats={stats} />

        {/* BOTTOM: Output Section */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 flex flex-col h-[800px]">
            
            {/* Toolbar */}
            <div className="p-3 border-b border-slate-200 flex flex-wrap gap-2 items-center bg-slate-50 rounded-t-xl sticky top-0 z-10">
                <button 
                    onClick={() => setActiveTab('map')}
                    className={`px-4 py-2 rounded-md text-sm font-medium flex items-center gap-2 transition-colors ${activeTab === 'map' ? 'bg-white shadow text-blue-600 border border-slate-100' : 'text-slate-500 hover:text-slate-700 hover:bg-slate-200'}`}
                >
                    <MapIcon size={16} /> Map View
                </button>
                <button 
                    onClick={() => setActiveTab('data')}
                    className={`px-4 py-2 rounded-md text-sm font-medium flex items-center gap-2 transition-colors ${activeTab === 'data' ? 'bg-white shadow text-blue-600 border border-slate-100' : 'text-slate-500 hover:text-slate-700 hover:bg-slate-200'}`}
                >
                    <TableIcon size={16} /> Data Table
                </button>
                
                {gpsPoints.length > 0 && availableDates.length > 0 && (
                    <div className="flex items-center gap-2 border-l border-r border-slate-200 px-3 mx-1">
                        <Calendar size={16} className="text-slate-500" />
                        <select 
                            value={selectedDate} 
                            onChange={e => setSelectedDate(e.target.value)}
                            className="text-sm border border-slate-300 rounded-md py-1.5 px-2 bg-slate-50 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 min-w-[140px]"
                        >
                            <option value="all">All Dates ({gpsPoints.length})</option>
                            {availableDates.map(date => (
                                <option key={date} value={date}>{date}</option>
                            ))}
                        </select>
                    </div>
                )}

                {gpsPoints.length > 0 && (
                    <>
                         <button 
                            onClick={() => generateKML(filteredPoints, duplicateGroups, selectedColumns)}
                            className="px-3 py-1.5 bg-emerald-50 text-emerald-600 hover:bg-emerald-100 border border-emerald-200 rounded-md text-sm font-medium flex items-center gap-1.5 ml-auto"
                        >
                            <Download size={14} /> KML
                        </button>
                        <button 
                            onClick={() => generateCSV(filteredPoints, Array.from(selectedColumns))}
                            className="px-3 py-1.5 bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-300 rounded-md text-sm font-medium flex items-center gap-1.5"
                        >
                            <Download size={14} /> CSV
                        </button>
                        <div className="relative">
                            <button 
                                onClick={() => setShowColumnSelector(!showColumnSelector)}
                                className="px-3 py-1.5 bg-white text-slate-600 hover:bg-slate-50 border border-slate-300 rounded-md text-sm font-medium flex items-center gap-1.5"
                            >
                                <Settings size={14} /> Columns
                            </button>
                            {showColumnSelector && (
                                <div className="absolute right-0 top-full mt-2 w-64 bg-white border border-slate-200 rounded-lg shadow-xl z-20 p-4 max-h-80 overflow-y-auto">
                                    <div className="text-xs font-bold text-slate-500 mb-2 uppercase tracking-wider">Toggle Columns</div>
                                    <div className="space-y-2">
                                        {availableColumns.map(col => (
                                            <label key={col} className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                                                <input 
                                                    type="checkbox" 
                                                    checked={selectedColumns.has(col)} 
                                                    onChange={() => toggleColumn(col)}
                                                    className="rounded text-blue-600 focus:ring-blue-500"
                                                />
                                                <span className="truncate">{col}</span>
                                            </label>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>

            {/* Content Area */}
            <div className="flex-1 p-0 overflow-hidden relative flex flex-col">
                {gpsPoints.length === 0 ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400">
                         <TableIcon size={64} className="mb-4 opacity-20" />
                         <p className="text-lg font-medium">No data loaded</p>
                         <p className="text-sm">Upload a file or paste data above</p>
                    </div>
                ) : (
                    <>
                        {activeTab === 'data' && (
                            <div className="h-full flex flex-col">
                                {/* Sticky Header */}
                                <div 
                                    ref={headerRef}
                                    className="bg-slate-300 text-slate-800 font-extrabold text-xs uppercase overflow-hidden flex-none border-b border-slate-400"
                                    style={{
                                        display: 'grid',
                                        gridTemplateColumns: `repeat(${selectedColumns.size}, minmax(140px, 1fr))`
                                    }}
                                >
                                    {Array.from(selectedColumns).map(col => (
                                        <div key={col} className="p-3 border-r border-slate-400 whitespace-nowrap overflow-hidden text-ellipsis" title={col}>
                                            {col}
                                        </div>
                                    ))}
                                </div>
                                
                                {/* Virtual List */}
                                <div className="flex-1">
                                    <AutoSizer>
                                        {({ height, width }) => (
                                            <List
                                                height={height}
                                                width={width}
                                                itemCount={filteredPoints.length}
                                                itemSize={36} // Fixed row height
                                                outerRef={listOuterRef}
                                            >
                                                {Row}
                                            </List>
                                        )}
                                    </AutoSizer>
                                </div>
                            </div>
                        )}

                        {activeTab === 'map' && (
                            <div className="h-full w-full">
                                <MapViewer 
                                    points={filteredPoints} 
                                    duplicateGroups={duplicateGroups}
                                    onManualAdd={handleManualAdd}
                                    onSnapToRoute={handleSnapToRoute}
                                />
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
      </main>
    </div>
  );
};

export default App;