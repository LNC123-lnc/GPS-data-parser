import * as XLSX from 'xlsx';
import { GPSPoint, DuplicateGroup } from '../types';

// Pre-defined distinct colors for duplicate groups
const DISTINCT_COLORS = [
  '#ef4444', // Red
  '#eab308', // Yellow
  '#3b82f6', // Blue
  '#22c55e', // Green
  '#d946ef', // Magenta
  '#06b6d4', // Cyan
  '#8b5cf6', // Purple
  '#f97316', // Orange
  '#64748b', // Grey
  '#881337'  // Maroon
];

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

const formatTimestamp = (timestamp: string): string => {
  if (!timestamp || timestamp === '00000000000') return '未知时间';
  const str = timestamp.toString();
  if (str.length >= 14) {
    const year = str.substring(0, 4);
    const month = str.substring(4, 6);
    const day = str.substring(6, 8);
    const hour = str.substring(8, 10);
    const minute = str.substring(10, 12);
    const second = str.substring(12, 14);
    return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
  }
  return timestamp;
};

export const parseGPSData = (input: string): { points: GPSPoint[], groups: Map<string, string> } => {
  const lines = input.split('\n');
  const points: GPSPoint[] = [];
  
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    
    const pointData: Record<string, string> = {};
    const regex = /([a-zA-Z0-9\s&]+)\(([^)]*)\)/g;
    let match;
    let hasMatch = false;
    
    while ((match = regex.exec(line)) !== null) {
      hasMatch = true;
      const key = match[1].trim();
      const value = match[2].trim();
      pointData[key] = value;
    }
    
    let latitude = parseFloat(pointData['Latitude']);
    let longitude = parseFloat(pointData['Longitude']);
    
    // Fallback for simple coordinate pairs
    if (!hasMatch) {
        const coordMatches = line.match(/(\d+\.\d+)\s+(\d+\.\d+)/);
        if (coordMatches && coordMatches.length >= 3) {
            latitude = parseFloat(coordMatches[1]);
            longitude = parseFloat(coordMatches[2]);
            if (!isNaN(latitude) && !isNaN(longitude)) {
                 hasMatch = true;
            }
        }
    }

    if (hasMatch && !isNaN(latitude) && !isNaN(longitude) && latitude !== 0 && longitude !== 0) {
      const timestamp = pointData['UTC Time'] ? formatTimestamp(pointData['UTC Time']) : `Row ${index + 1}`;
      
      points.push({
        index: points.length + 1,
        latitude,
        longitude,
        altitude: parseInt(pointData['Altitude']) || 0,
        speed: parseInt(pointData['Speed']) || 0,
        motionState: pointData['Ignition & Motion State'] || pointData['Motion State'] || 'N/A',
        gpsSat: parseInt(pointData['GPS Satellite number']) || 0,
        bdsSat: parseInt(pointData['BEIDOU Satellite number']) || 0,
        timestamp,
        isDuplicate: false,
        positioningType: pointData['Positioning Point Type'] || '00',
        description: `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`,
        allAttributes: pointData,
        isChecked: true
      });
    }
  });

  // Analyze Duplicates
  const pointMap = new Map<string, number[]>();
  const duplicateGroups = new Map<string, string>();
  
  points.forEach(point => {
    const key = `${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}`;
    if (!pointMap.has(key)) pointMap.set(key, []);
    pointMap.get(key)!.push(point.index);
  });
  
  let groupIndex = 0;
  pointMap.forEach((indices, key) => {
    if (indices.length > 1) {
      const color = DISTINCT_COLORS[groupIndex % DISTINCT_COLORS.length];
      duplicateGroups.set(key, color);
      groupIndex++;
      
      indices.forEach(idx => {
        const point = points[idx - 1];
        point.isDuplicate = true;
        point.duplicateGroupKey = key;
      });
    }
  });

  return { points, groups: duplicateGroups };
};
