import React, { useState, useMemo } from 'react';
import { UploadCloud, FileText, Download, Settings, Trash2, Map as MapIcon, Table as TableIcon, ChevronDown, ChevronUp } from 'lucide-react';
import { parseGPSData, parseExcelFile, parseTextFile } from './utils/parser';
import { generateKML, generateCSV } from './utils/exporter';
import { StatsCards } from './components/StatsCards';
import { MapViewer } from './components/MapViewer';
import { GPSPoint, GPSStats } from './types';

const SAMPLE_DATA = `IMEI	Message	Type	Time
861076082261510	Header(+RPT:) Latitude(31.813734) Longitude(119.98702) Altitude(87) Speed(0) UTC Time(20260109065951) Positioning Point Type(03)	Receive	2026-01-09`;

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
  const [gpsPoints, setGpsPoints] = useState<GPSPoint[]>([]);
  const [duplicateGroups, setDuplicateGroups] = useState<Map<string, string>>(new Map());
  const [isLoading, setIsLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{type: 'success'|'error'|'info', text: string} | null>(null);
  const [availableColumns, setAvailableColumns] = useState<string[]>([]);
  const [selectedColumns, setSelectedColumns] = useState<Set<string>>(new Set());
  const [showColumnSelector, setShowColumnSelector] = useState(false);
  const [isInputCollapsed, setIsInputCollapsed] = useState(false);
  
  // Navigation Tab State
  const [activeTab, setActiveTab] = useState<'data' | 'map'>('data');

  // Computed Stats
  const stats: GPSStats | null = useMemo(() => {
    if (gpsPoints.length === 0) return null;
    const alts = gpsPoints.map(p => p.altitude);
    const times = gpsPoints.map(p => p.timestamp).sort();
    return {
      total: gpsPoints.length,
      duplicates: gpsPoints.filter(p => p.isDuplicate).length,
      minAlt: Math.min(...alts),
      maxAlt: Math.max(...alts),
      timeStart: times[0] || '-',
      timeEnd: times[times.length - 1] || '-'
    };
  }, [gpsPoints]);

  const handleParse = async () => {
    if (!inputText.trim()) {
      setStatusMsg({ type: 'error', text: 'Please enter data or upload a file first.' });
      return;
    }

    setIsLoading(true);
    setStatusMsg(null);

    // Small delay to allow UI to show loading state
    setTimeout(() => {
      try {
        const result = parseGPSData(inputText);
        if (result.points.length === 0) {
            setStatusMsg({ type: 'error', text: 'No valid GPS data found in input.' });
            setIsLoading(false);
            return;
        }

        setGpsPoints(result.points);
        setDuplicateGroups(result.groups);
        
        // Extract columns
        const cols = new Set<string>(['index', 'latitude', 'longitude', 'altitude', 'timestamp', 'speed']);
        result.points.forEach(p => Object.keys(p.allAttributes).forEach(k => cols.add(k)));
        const colArray = Array.from(cols);
        setAvailableColumns(colArray);
        setSelectedColumns(new Set(colArray.slice(0, 8))); // Select first few by default

        setStatusMsg({ type: 'success', text: `Successfully parsed ${result.points.length} points.` });
        setActiveTab('map'); // Auto switch to map
        setIsInputCollapsed(true); // Auto collapse input to show map better
      } catch (e) {
        setStatusMsg({ type: 'error', text: 'Parsing failed.' });
        console.error(e);
      } finally {
        setIsLoading(false);
      }
    }, 100);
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
      setInputText(text);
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
        timestamp: new Date().toLocaleString(),
        isDuplicate: false,
        positioningType: 'Manual',
        description: 'Manual',
        allAttributes: {},
        isChecked: true
    };
    setGpsPoints(prev => [...prev, newPoint]);
    setStatusMsg({ type: 'success', text: 'Added manual point.' });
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
    
    for (let i = 0; i < pointsToModifyCount; i++) {
        const pointIdx = startArrIdx + i;
        
        // strictly update geometry. 
        // We do NOT change positioningType, preserving existing data for visualization.
        updatedPoints[pointIdx] = {
            ...updatedPoints[pointIdx],
            latitude: Number(newCoords[i].lat.toFixed(6)),
            longitude: Number(newCoords[i].lng.toFixed(6)),
            description: `Snapped to route`,
            isDuplicate: false, // Reset duplicate status as coords changed
        };
    }

    setGpsPoints(updatedPoints);
    setStatusMsg({ type: 'success', text: `Snapped ${pointsToModifyCount} points to manual route.` });
  };

  const toggleColumn = (col: string) => {
      const next = new Set(selectedColumns);
      if (next.has(col)) next.delete(col);
      else next.add(col);
      setSelectedColumns(next);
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
              GPS Parser Pro
            </h1>
          </div>
          <div className="text-sm text-slate-500">v2.3.0</div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8 space-y-6">
        
        {/* TOP: Input Section */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            <div 
                className="p-4 border-b border-slate-100 bg-slate-50 flex justify-between items-center cursor-pointer hover:bg-slate-100 transition-colors"
                onClick={() => setIsInputCollapsed(!isInputCollapsed)}
            >
                <h2 className="font-semibold flex items-center gap-2 text-slate-700">
                    <UploadCloud size={18} className="text-blue-500"/> Data Input 
                    {stats && <span className="text-xs font-normal text-slate-400 ml-2">({stats.total} points loaded)</span>}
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
                                    {isLoading ? <span className="animate-spin text-xl">⟳</span> : 'Parse Data'}
                                </button>
                                <button 
                                     onClick={() => setInputText(SAMPLE_DATA)}
                                     className="px-4 py-2 border border-slate-200 rounded-lg hover:bg-slate-100 text-slate-600 text-sm font-medium"
                                >
                                    Sample
                                </button>
                                <button 
                                     onClick={() => { setInputText(''); setGpsPoints([]); setStatusMsg(null); }}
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
                            onChange={(e) => setInputText(e.target.value)}
                        />
                    </div>
                </div>
            )}
        </div>

        {/* Stats Section */}
        <StatsCards stats={stats} />

        {/* BOTTOM: Output Section (Full Width) */}
        {/* Changed min-h-[800px] to h-[800px] to enable proper internal scrolling for sticky header */}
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
                
                <div className="h-4 w-px bg-slate-300 mx-2 hidden md:block"></div>

                {gpsPoints.length > 0 && (
                    <>
                         <button 
                            onClick={() => generateKML(gpsPoints, duplicateGroups, selectedColumns)}
                            className="px-3 py-1.5 bg-emerald-50 text-emerald-600 hover:bg-emerald-100 border border-emerald-200 rounded-md text-sm font-medium flex items-center gap-1.5 ml-auto"
                        >
                            <Download size={14} /> KML
                        </button>
                        <button 
                            onClick={() => generateCSV(gpsPoints, Array.from(selectedColumns))}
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
            <div className="flex-1 p-0 overflow-hidden relative">
                {gpsPoints.length === 0 ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400">
                         <TableIcon size={64} className="mb-4 opacity-20" />
                         <p className="text-lg font-medium">No data loaded</p>
                         <p className="text-sm">Upload a file or paste data above</p>
                    </div>
                ) : (
                    <>
                        {activeTab === 'data' && (
                            <div className="h-full overflow-auto">
                                <table className="w-full text-sm text-left border-collapse">
                                    <thead className="bg-slate-300 sticky top-0 z-30 shadow-sm text-xs uppercase text-slate-800 font-extrabold">
                                        <tr>
                                            {Array.from(selectedColumns).map(col => (
                                                <th key={col} className="p-3 border-b border-r border-slate-400 whitespace-nowrap bg-slate-300">
                                                    {col}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200">
                                        {(() => {
                                            let groupIndex = 0;
                                            return gpsPoints.map((point, idx) => {
                                                if (idx > 0) {
                                                    const prev = gpsPoints[idx - 1];
                                                    // Group by exact lat/long coordinates
                                                    if (point.latitude !== prev.latitude || point.longitude !== prev.longitude) {
                                                        groupIndex++;
                                                    }
                                                }
                                                
                                                // Alternate colors based on GROUP, not row index.
                                                // This creates blocks of same color for identical coordinates.
                                                const isGroupEven = groupIndex % 2 === 0;
                                                const rowBg = isGroupEven ? 'bg-white' : 'bg-blue-50';

                                                return (
                                                    <tr 
                                                        key={idx} 
                                                        className={`hover:bg-blue-200 transition-colors ${rowBg}`}
                                                    >
                                                        {Array.from(selectedColumns).map((col: string) => {
                                                            let content = (point.allAttributes as any)[col] || (point as any)[col];
                                                            
                                                            // Special formatting
                                                            if (col === 'isDuplicate') {
                                                                content = point.isDuplicate ? 
                                                                    <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-xs font-bold border border-red-200">Yes</span> : 
                                                                    <span className="text-slate-400">-</span>;
                                                            }

                                                            return (
                                                                <td key={`${idx}-${col}`} className="p-3 border-r border-slate-200 whitespace-nowrap text-slate-700 font-mono text-xs">
                                                                    {content}
                                                                </td>
                                                            );
                                                        })}
                                                    </tr>
                                                );
                                            });
                                        })()}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        {activeTab === 'map' && (
                            <div className="h-full w-full">
                                <MapViewer 
                                    points={gpsPoints} 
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