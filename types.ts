export interface GPSPoint {
  index: number;
  latitude: number;
  longitude: number;
  altitude: number;
  speed: number;
  motionState: string;
  gpsSat: number;
  bdsSat: number;
  timestamp: string;
  isDuplicate: boolean;
  duplicateGroupKey?: string;
  positioningType: string;
  description: string;
  allAttributes: Record<string, string>;
  isChecked?: boolean;
  isGroupEven?: boolean; // Optimization for UI rendering
}

export interface GPSStats {
  total: number;
  duplicates: number;
  timeStart: string;
  timeEnd: string;
  minAlt: number;
  maxAlt: number;
}

export interface DuplicateGroup {
  key: string;
  color: string;
  indices: number[];
}

export type ParseStatus = 'idle' | 'parsing' | 'success' | 'error';