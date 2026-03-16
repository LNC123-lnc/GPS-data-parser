import * as XLSX from 'xlsx';
import { GPSPoint, DuplicateGroup } from '../types';

export const parseExcelFile = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        const jsonData = XLSX.utils.sheet_to_json(firstSheet, { header: 1 }) as any[][];
        
        const textData = jsonData.map(row => 
          Array.isArray(row) ? row.join('\t') : row
        ).join('\n');
        
        resolve(textData);
      } catch (error) {
        reject(error);
      }
    };
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
};

export const parseTextFile = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      resolve(e.target?.result as string);
    };
    reader.onerror = reject;
    reader.readAsText(file);
  });
};

// --- Web Worker Source Code ---
// We embed the worker code as a string to avoid external file dependencies in this setup.
const WORKER_CODE = `
  const DISTINCT_COLORS = [
    '#ef4444', '#eab308', '#3b82f6', '#22c55e', '#d946ef', 
    '#06b6d4', '#8b5cf6', '#f97316', '#64748b', '#881337'
  ];

  const formatTimestamp = (timestamp) => {
    if (!timestamp || timestamp === '00000000000') return '未知时间';
    const str = timestamp.toString();
    if (str.length >= 14 && !isNaN(Number(str))) {
      const year = str.substring(0, 4);
      const month = str.substring(4, 6);
      const day = str.substring(6, 8);
      const hour = str.substring(8, 10);
      const minute = str.substring(10, 12);
      const second = str.substring(12, 14);
      return \`\${year}-\${month}-\${day} \${hour}:\${minute}:\${second}\`;
    }
    return timestamp;
  };

  const parseNMEACoord = (val, dir) => {
      if (!val || val.length < 4) return 0;
      const dotIndex = val.indexOf('.');
      if (dotIndex === -1) return 0;
      const degDigits = dotIndex - 2;
      const degrees = parseFloat(val.substring(0, degDigits));
      const minutes = parseFloat(val.substring(degDigits));
      let decimal = degrees + (minutes / 60);
      if (dir === 'S' || dir === 'W') decimal = decimal * -1;
      return decimal;
  };

  const formatNMEATime = (timeStr, dateStr) => {
      if (!timeStr) return '';
      const h = timeStr.substring(0, 2);
      const m = timeStr.substring(2, 4);
      const s = timeStr.substring(4, 6);
      let datePart = '';
      if (dateStr && dateStr.length === 6) {
          const d = dateStr.substring(0, 2);
          const mo = dateStr.substring(2, 4);
          const y = '20' + dateStr.substring(4, 6); 
          datePart = \`\${y}-\${mo}-\${d} \`;
      }
      return \`\${datePart}\${h}:\${m}:\${s}\`;
  };

  self.onmessage = (e) => {
    const input = e.data;
    const points = [];
    const pointMap = new Map();
    const duplicateGroups = new Map();
    
    let visualGroupIndex = 0;
    let cursor = 0;
    const totalLen = input.length;
    
    // Config: Process for X ms before yielding to allow progress updates
    const CHUNK_TIME_MS = 16; 
    let lineCount = 0;

    function processChunk() {
        const startTime = performance.now();
        
        while (cursor < totalLen) {
            // Memory Optimization: Use indexOf instead of split() to avoid massive array allocation
            let nextNewLine = input.indexOf('\\n', cursor);
            if (nextNewLine === -1) nextNewLine = totalLen;
            
            const lineRaw = input.substring(cursor, nextNewLine);
            cursor = nextNewLine + 1; // Move past \\n
            
            const line = lineRaw.trim();
            if (line) {
                let latitude = 0;
                let longitude = 0;
                let altitude = 0;
                let speed = 0;
                let timestamp = '';
                let positioningType = '00';
                let satellites = 0;
                let validNMEA = false;
                const allAttributes = {};

                // --- NMEA Parsing ---
                if (line.startsWith('$')) {
                    const parts = line.split(',');
                    const type = parts[0].substring(3);

                    if (type === 'GGA' && parts.length >= 10) {
                        const latRaw = parts[2];
                        const latDir = parts[3];
                        const lonRaw = parts[4];
                        const lonDir = parts[5];
                        const qual = parts[6];
                        
                        if (qual !== '0' && latRaw && lonRaw) {
                            latitude = parseNMEACoord(latRaw, latDir);
                            longitude = parseNMEACoord(lonRaw, lonDir);
                            altitude = parseFloat(parts[9]) || 0;
                            satellites = parseInt(parts[7]) || 0;
                            timestamp = formatNMEATime(parts[1]); 
                            positioningType = qual === '1' ? 'GPS' : qual === '2' ? 'DGPS' : qual;
                            validNMEA = true;
                            
                            allAttributes['Raw'] = line;
                            allAttributes['Protocol'] = 'NMEA-GGA';
                            allAttributes['Quality'] = qual;
                            allAttributes['HDOP'] = parts[8];
                        }
                    } else if (type === 'RMC' && parts.length >= 10) {
                        const status = parts[2];
                        const latRaw = parts[3];
                        const latDir = parts[4];
                        const lonRaw = parts[5];
                        const lonDir = parts[6];
                        
                        if (status === 'A' && latRaw && lonRaw) {
                            latitude = parseNMEACoord(latRaw, latDir);
                            longitude = parseNMEACoord(lonRaw, lonDir);
                            const speedKnots = parseFloat(parts[7]) || 0;
                            speed = Math.round(speedKnots * 1.852); 
                            timestamp = formatNMEATime(parts[1], parts[9]);
                            positioningType = 'NMEA';
                            validNMEA = true;
                            allAttributes['Raw'] = line;
                            allAttributes['Protocol'] = 'NMEA-RMC';
                            allAttributes['Speed(knots)'] = speedKnots.toFixed(1);
                            allAttributes['Course'] = parts[8];
                        }
                    }
                }

                // --- Text Parsing ---
                if (!validNMEA) {
                    const regex = /([a-zA-Z0-9\\s&]+)\\(([^)]*)\\)/g;
                    let match;
                    let hasMatch = false;
                    
                    while ((match = regex.exec(line)) !== null) {
                        hasMatch = true;
                        const key = match[1].trim();
                        const value = match[2].trim();
                        // Special handling for some keys
                        if (key === 'Latitude') latitude = parseFloat(value);
                        else if (key === 'Longitude') longitude = parseFloat(value);
                        else if (key === 'Altitude') altitude = parseInt(value) || 0;
                        else if (key === 'Speed') speed = parseInt(value) || 0;
                        else if (key === 'UTC Time') timestamp = formatTimestamp(value);
                        else if (key === 'GPS Satellite number') satellites = parseInt(value) || 0;
                        else if (key === 'Positioning Point Type') {
                            positioningType = value || '00';
                            allAttributes[key] = value;
                        }
                        else allAttributes[key] = value;
                    }
                    
                    // Fallback to simple coordinate matching
                    if (!hasMatch) {
                        const coordMatches = line.match(/(\\d+\\.\\d+)\\s+(\\d+\\.\\d+)/);
                        if (coordMatches && coordMatches.length >= 3 && !line.includes(',') && !line.includes('$')) {
                             latitude = parseFloat(coordMatches[1]);
                             longitude = parseFloat(coordMatches[2]);
                             if (!isNaN(latitude) && !isNaN(longitude)) hasMatch = true;
                        }
                    }

                    if (hasMatch && !isNaN(latitude) && !isNaN(longitude) && (latitude !== 0 || longitude !== 0)) {
                        if (!timestamp) timestamp = \`Row \${lineCount + 1}\`;
                        const motion = allAttributes['Ignition & Motion State'] || allAttributes['Motion State'];
                        if(motion) allAttributes['Motion'] = motion;
                        validNMEA = true;
                    }
                }

                if (validNMEA && !isNaN(latitude) && !isNaN(longitude)) {
                     const newIndex = points.length + 1;
                     const newPoint = {
                        index: newIndex,
                        latitude,
                        longitude,
                        altitude,
                        speed,
                        motionState: allAttributes['Motion'] || 'N/A',
                        gpsSat: satellites,
                        bdsSat: 0,
                        timestamp: timestamp,
                        isDuplicate: false,
                        positioningType,
                        description: \`\${latitude.toFixed(6)}, \${longitude.toFixed(6)}\`,
                        allAttributes,
                        isChecked: true,
                        isGroupEven: false
                    };

                    // On-the-fly Visual Grouping
                    if (points.length > 0) {
                        const prev = points[points.length - 1];
                        if (newPoint.latitude !== prev.latitude || newPoint.longitude !== prev.longitude) {
                            visualGroupIndex++;
                        }
                    }
                    newPoint.isGroupEven = visualGroupIndex % 2 === 0;

                    // On-the-fly Duplicate Map Building
                    const key = \`\${latitude.toFixed(6)},\${longitude.toFixed(6)}\`;
                    if (!pointMap.has(key)) pointMap.set(key, []);
                    pointMap.get(key).push(newIndex); // Store 1-based index

                    points.push(newPoint);
                }
            }
            lineCount++;

            // Time slice check
            if (performance.now() - startTime > CHUNK_TIME_MS) {
                // Post progress
                const progress = Math.min(99, Math.round((cursor / totalLen) * 100));
                self.postMessage({ type: 'progress', data: progress });
                
                // Yield
                setTimeout(processChunk, 0);
                return;
            }
        }

        // --- Finalization Phase: Duplicate Analysis ---
        let dupGroupIndex = 0;
        pointMap.forEach((indices, key) => {
            if (indices.length > 1) {
                const color = DISTINCT_COLORS[dupGroupIndex % DISTINCT_COLORS.length];
                duplicateGroups.set(key, color);
                dupGroupIndex++;
                
                indices.forEach(idx => {
                    // indices are 1-based, array is 0-based
                    const p = points[idx - 1]; 
                    if (p) {
                        p.isDuplicate = true;
                        p.duplicateGroupKey = key;
                    }
                });
            }
        });

        self.postMessage({ 
             type: 'complete', 
             data: { 
                points, 
                groups: Array.from(duplicateGroups.entries()) 
             } 
        });
    }

    processChunk();
  };
`;

// Optimized async parser using Web Worker
export const parseGPSData = (input: string, onProgress?: (percent: number) => void): Promise<{ points: GPSPoint[], groups: Map<string, string> }> => {
  return new Promise((resolve, reject) => {
    // Create worker from string
    const blob = new Blob([WORKER_CODE], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    const worker = new Worker(workerUrl);
    
    worker.onmessage = (e) => {
      const { type, data } = e.data;
      
      if (type === 'progress') {
        onProgress?.(data);
      } else if (type === 'complete') {
        // Reconstruct Map from array of entries
        const groups = new Map<string, string>(data.groups as [string, string][]);
        resolve({ points: data.points, groups });
        worker.terminate();
        URL.revokeObjectURL(workerUrl);
      } else if (type === 'error') {
        reject(data);
        worker.terminate();
        URL.revokeObjectURL(workerUrl);
      }
    };
    
    worker.onerror = (err) => {
        reject(err);
        worker.terminate();
        URL.revokeObjectURL(workerUrl);
    };
    
    worker.postMessage(input);
  });
};
