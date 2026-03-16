import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import html2canvas from 'html2canvas';
import { GPSPoint } from '../types';
import { 
  Maximize, 
  Trash2, 
  Camera, 
  AlertTriangle, 
  Tag, 
  PenTool,
  Move,
  GitCommit,
  RotateCcw,
  Layers
} from 'lucide-react';

interface Props {
  points: GPSPoint[];
  duplicateGroups: Map<string, string>;
  onManualAdd: (lat: number, lng: number) => void;
  onSnapToRoute: (path: {lat: number, lng: number}[], startIndex: number, endIndex: number) => void;
}

// Helper to determine color based on Positioning Point Type
const getTypeColor = (type: string) => {
    // Normalize type to handle '00' vs '0' or '03' vs '3'
    const t = String(type).trim();
    
    switch(t) {
        case '00': 
        case '0':
            return '#3b82f6'; // Blue (Standard GPS)
            
        case '02': 
        case '2':
            return '#eab308'; // Yellow (Weak/Partial)
            
        case '03': 
        case '3':
            return '#06b6d4'; // Cyan (Sample/Generic)
            
        case '04': 
        case '4':
            return '#f97316'; // Orange (Cached/Low Accuracy)
            
        case '05': 
        case '5':
            return '#10b981'; // Emerald (Wifi/Network)
            
        case 'Manual': 
            return '#8b5cf6'; // Violet (Manual points)
            
        case 'Snapped': 
            return '#d946ef'; // Magenta (Fallback for snapped if explicitly set)
            
        default: 
            return '#64748b'; // Slate (Unknown)
    }
}

export const MapViewer: React.FC<Props> = ({ points, duplicateGroups, onManualAdd, onSnapToRoute }) => {
  const mapRef = useRef<L.Map | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const markersLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const pathRef = useRef<L.Polyline | null>(null);
  const manualLayerRef = useRef<L.Polyline | null>(null);
  const manualMarkersRef = useRef<L.Layer[]>([]);
  const renderTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null); // For chunked rendering
  
  const [highlightDuplicates, setHighlightDuplicates] = useState(false);
  const [showLabels, setShowLabels] = useState(false); 
  const [isDrawing, setIsDrawing] = useState(false);
  const [manualPoints, setManualPoints] = useState<L.LatLng[]>([]);
  const [snapStartIdx, setSnapStartIdx] = useState<string>('');
  const [snapEndIdx, setSnapEndIdx] = useState<string>('');
  const [loadingProgress, setLoadingProgress] = useState(0);

  // Initialize Map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    // Define Base Layers
    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19
    });

    const googleSat = L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
      attribution: '© Google',
      maxZoom: 20
    });

    const googleStreets = L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
      attribution: '© Google',
      maxZoom: 20
    });

    // Initialize map
    mapRef.current = L.map(containerRef.current, {
        preferCanvas: true,
        layers: [osm] // Default to OSM
    }).setView([39.9042, 116.4074], 13);

    // Add Layer Control
    const baseMaps = {
        "OpenStreetMap": osm,
        "Google Satellite": googleSat,
        "Google Streets": googleStreets
    };
    L.control.layers(baseMaps, undefined, { position: 'topright' }).addTo(mapRef.current);
    
    L.control.scale({ imperial: false }).addTo(mapRef.current);
    markersLayerGroupRef.current = L.layerGroup().addTo(mapRef.current);

    return () => {
      if (renderTimeoutRef.current) clearTimeout(renderTimeoutRef.current);
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  // Update Map Markers and Path (Chunked)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    
    // Clean up previous render task
    if (renderTimeoutRef.current) clearTimeout(renderTimeoutRef.current);
    
    // Clear existing
    if (markersLayerGroupRef.current) markersLayerGroupRef.current.clearLayers();
    if (pathRef.current) map.removeLayer(pathRef.current);
    setLoadingProgress(0);

    if (points.length === 0) return;

    // 1. Draw Polyline immediately (fast)
    const latLngs = points.map(p => [p.latitude, p.longitude] as L.LatLngExpression);
    if (latLngs.length > 1) {
        pathRef.current = L.polyline(latLngs, {
            color: highlightDuplicates ? '#cbd5e1' : '#3b82f6',
            weight: 3,
            opacity: 0.8, // Increased opacity slightly for satellite visibility
            dashArray: highlightDuplicates ? '5, 5' : undefined
        }).addTo(map);
    }

    // Auto-fit immediately based on path
    if (!isDrawing && latLngs.length > 0) {
       const bounds = L.latLngBounds(latLngs);
       map.fitBounds(bounds.pad(0.1));
    }

    // 2. Add Markers in chunks
    const chunkSize = 2000;
    let index = 0;

    const addChunk = () => {
        const chunkMarkers: L.Layer[] = [];
        const limit = Math.min(index + chunkSize, points.length);

        for (let i = index; i < limit; i++) {
            const point = points[i];
            const isDup = point.isDuplicate;

            let finalColor = getTypeColor(point.positioningType);
            let borderColor = '#fff';
            let weight = 1;

            if (point.positioningType === 'Snapped') {
                const cycledType = point.allAttributes?.['Positioning Point Type'];
                if (cycledType) {
                    finalColor = getTypeColor(cycledType);
                }
                borderColor = '#d946ef'; // Magenta border for snapped points
                weight = 2;
            }

            if (isDup && highlightDuplicates) {
                const groupColor = point.duplicateGroupKey ? duplicateGroups.get(point.duplicateGroupKey) : null;
                finalColor = groupColor || '#ef4444'; 
            }

            const marker = L.circleMarker([point.latitude, point.longitude], {
                radius: 6,
                fillColor: finalColor,
                color: borderColor, 
                weight: weight,
                opacity: 1,
                fillOpacity: 0.8
            });

            marker.bindPopup(`
                <div class="font-sans text-sm p-1">
                    <h4 class="font-bold border-b pb-1 mb-2">Point #${point.index}</h4>
                    <p><b>Lat:</b> ${point.latitude}</p>
                    <p><b>Lng:</b> ${point.longitude}</p>
                    <p><b>Alt:</b> ${point.altitude}m</p>
                    <p><b>Time:</b> ${point.timestamp}</p>
                    <p><b>Type:</b> <span style="color:${finalColor}; font-weight:bold">${point.positioningType}</span></p>
                    ${isDup ? `<p class="text-red-500 font-bold mt-2">Duplicate Group</p>` : ''}
                </div>
            `);

            if (showLabels) {
                marker.bindTooltip(
                    `${point.index}`, 
                    { permanent: true, direction: 'top', className: 'text-xs font-bold bg-transparent border-none shadow-none text-black' }
                );
            }
            
            chunkMarkers.push(marker);
        }

        if (markersLayerGroupRef.current) {
            // Using a temporary feature group or just adding to the layer group
            chunkMarkers.forEach(m => markersLayerGroupRef.current?.addLayer(m));
        }

        index = limit;
        setLoadingProgress(Math.min(100, Math.round((index / points.length) * 100)));

        if (index < points.length) {
            renderTimeoutRef.current = setTimeout(addChunk, 0); // Next tick
        } else {
            setLoadingProgress(0); // Done
        }
    };

    addChunk();

  }, [points, highlightDuplicates, showLabels, duplicateGroups]);


  // Manual Drawing Logic
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: L.LeafletMouseEvent) => {
        if (!isDrawing) return;
        setManualPoints(prev => [...prev, e.latlng]);
    };

    map.on('click', handleClick);

    if (manualLayerRef.current) map.removeLayer(manualLayerRef.current);
    manualMarkersRef.current.forEach(m => map.removeLayer(m));
    manualMarkersRef.current = [];

    if (manualPoints.length > 0) {
        manualLayerRef.current = L.polyline(manualPoints, {
            color: '#ef4444',
            weight: 4,
            dashArray: '10, 10'
        }).addTo(map);
        
        manualPoints.forEach((p, idx) => {
             const m = L.circleMarker(p, { radius: 5, color: '#ef4444', fillColor: '#fff', fillOpacity: 1 }).addTo(map);
             manualMarkersRef.current.push(m);
        });
    }

    return () => {
        map.off('click', handleClick);
        if (manualLayerRef.current) map.removeLayer(manualLayerRef.current);
        manualMarkersRef.current.forEach(m => map?.removeLayer(m));
    };
  }, [isDrawing, manualPoints]);


  // Actions
  const handleCenter = () => {
     if (points.length > 0 && mapRef.current) {
        const latLngs = points.map(p => [p.latitude, p.longitude] as [number, number]);
        const bounds = L.latLngBounds(latLngs);
        mapRef.current.fitBounds(bounds, { maxZoom: 18 });
     }
  };

  const handleScreenshot = () => {
    if (containerRef.current) {
        html2canvas(containerRef.current, { useCORS: true }).then(canvas => {
            const link = document.createElement('a');
            link.download = `map_snapshot_${Date.now()}.png`;
            link.href = canvas.toDataURL();
            link.click();
        });
    }
  };

  const handleManualFinish = () => {
    const start = parseInt(snapStartIdx);
    const end = parseInt(snapEndIdx);

    if (!isNaN(start) && !isNaN(end) && manualPoints.length > 1) {
        const pathData = manualPoints.map(p => ({ lat: p.lat, lng: p.lng }));
        onSnapToRoute(pathData, start, end);
        setManualPoints([]);
        setIsDrawing(false);
        setSnapStartIdx('');
        setSnapEndIdx('');
    } else {
        manualPoints.forEach(p => onManualAdd(p.lat, p.lng));
        setManualPoints([]);
        setIsDrawing(false);
    }
  };

  const closeLoop = () => {
      if (manualPoints.length < 2) return;
      setManualPoints(prev => [...prev, prev[0]]);
  };

  const resetDrawing = () => {
      setManualPoints([]);
  };

  return (
    <div className="flex flex-col h-full bg-slate-100 relative">
        {loadingProgress > 0 && loadingProgress < 100 && (
             <div className="absolute top-0 left-0 w-full h-1 bg-slate-200 z-50">
                <div className="h-full bg-blue-500 transition-all duration-300" style={{ width: `${loadingProgress}%` }} />
             </div>
        )}

        <div className="p-2 border-b border-slate-200 flex justify-between items-center bg-white shadow-sm z-10">
            <h3 className="font-semibold text-slate-700 text-sm flex items-center gap-2">
                 Map Tools {loadingProgress > 0 && <span className="text-xs font-normal text-blue-500">({loadingProgress}%)</span>}
            </h3>
            <div className="flex gap-2 items-center">
                <button 
                    onClick={handleCenter}
                    className="p-1.5 text-slate-600 hover:bg-slate-100 rounded text-xs flex items-center gap-1 border border-slate-300"
                    title="Center & Zoom Street Level"
                >
                    <Move size={14} /> Center
                </button>
                <button 
                    onClick={() => setHighlightDuplicates(!highlightDuplicates)}
                    className={`p-1.5 rounded text-xs flex items-center gap-1 border transition-colors ${highlightDuplicates ? 'bg-amber-100 text-amber-700 border-amber-300' : 'text-slate-600 hover:bg-slate-100 border-slate-300'}`}
                    title="Highlight Duplicates"
                >
                    <AlertTriangle size={14} /> Dups
                </button>
                <button 
                    onClick={() => setShowLabels(!showLabels)}
                    className={`p-1.5 rounded text-xs flex items-center gap-1 border transition-colors ${showLabels ? 'bg-blue-50 text-blue-600 border-blue-200' : 'text-slate-600 hover:bg-slate-100 border-slate-300'}`}
                    title="Toggle Labels"
                >
                    <Tag size={14} /> ID
                </button>
                <button 
                    onClick={handleScreenshot}
                    className="p-1.5 text-slate-600 hover:bg-slate-100 rounded text-xs flex items-center gap-1 border border-slate-300"
                    title="Screenshot"
                >
                    <Camera size={14} /> Shot
                </button>
                
                <div className="w-px h-4 bg-slate-300 mx-1"></div>

                {!isDrawing ? (
                     <button 
                        onClick={() => setIsDrawing(true)}
                        className="p-1.5 text-white bg-blue-600 hover:bg-blue-700 rounded text-xs flex items-center gap-1 shadow-sm"
                     >
                        <PenTool size={14} /> Edit Path
                    </button>
                ) : (
                    <button 
                        onClick={() => { setIsDrawing(false); setManualPoints([]); }}
                        className="p-1.5 text-slate-600 bg-slate-200 hover:bg-slate-300 rounded text-xs flex items-center gap-1 shadow-sm"
                    >
                        Cancel
                    </button>
                )}

            </div>
        </div>
        
        <div className="relative flex-1 bg-slate-200 w-full min-h-0">
            <div ref={containerRef} className="w-full h-full z-0" style={{minHeight: '600px'}} />
            
            {/* Map Layer Control Hint (optional visual cue, though standard leaflet control is visible) */}
            
            {isDrawing && (
                <div className="absolute top-4 right-14 bg-white/95 p-4 rounded-xl shadow-xl backdrop-blur-sm z-[1000] w-72 border border-slate-200">
                    <h4 className="text-sm font-bold text-slate-700 mb-2 flex items-center gap-2">
                        <PenTool size={14}/> Drawing Mode
                    </h4>
                    
                    <div className="space-y-3">
                        <div className="text-xs text-slate-500 mb-2">
                            Click on map to draw route.
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="text-[10px] uppercase font-bold text-slate-500">Start Index</label>
                                <input 
                                    type="number" 
                                    value={snapStartIdx}
                                    onChange={e => setSnapStartIdx(e.target.value)}
                                    className="w-full p-1.5 border border-slate-300 rounded text-sm focus:ring-2 focus:ring-blue-500"
                                    placeholder="e.g. 100"
                                />
                            </div>
                            <div>
                                <label className="text-[10px] uppercase font-bold text-slate-500">End Index</label>
                                <input 
                                    type="number" 
                                    value={snapEndIdx}
                                    onChange={e => setSnapEndIdx(e.target.value)}
                                    className="w-full p-1.5 border border-slate-300 rounded text-sm focus:ring-2 focus:ring-blue-500"
                                    placeholder="e.g. 200"
                                />
                            </div>
                        </div>

                        <div className="flex gap-2 pt-2">
                             <button 
                                onClick={closeLoop}
                                disabled={manualPoints.length < 2}
                                className="flex-1 py-1.5 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs rounded border border-slate-300 disabled:opacity-50 flex justify-center items-center gap-1"
                            >
                                <RotateCcw size={12}/> Close Loop
                            </button>
                            <button 
                                onClick={resetDrawing}
                                className="p-1.5 text-red-500 hover:bg-red-50 rounded border border-red-200"
                                title="Clear"
                            >
                                <Trash2 size={14}/>
                            </button>
                        </div>

                        <button 
                            onClick={handleManualFinish}
                            disabled={manualPoints.length < 2}
                            className="w-full py-2 bg-emerald-500 hover:bg-emerald-600 text-white text-sm rounded-lg shadow-sm disabled:opacity-50 font-medium flex justify-center items-center gap-2"
                        >
                            <GitCommit size={16}/> 
                            {snapStartIdx && snapEndIdx ? 'Snap Points to Line' : 'Add Points Manually'}
                        </button>
                    </div>
                </div>
            )}
        </div>
    </div>
  );
};