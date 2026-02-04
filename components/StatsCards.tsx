import React from 'react';
import { GPSStats } from '../types';
import { Activity, MapPin, Clock, Mountain } from 'lucide-react';

interface Props {
  stats: GPSStats | null;
}

export const StatsCards: React.FC<Props> = ({ stats }) => {
  if (!stats) return null;

  const percentDup = stats.total > 0 ? ((stats.duplicates / stats.total) * 100).toFixed(1) : '0.0';

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
      <div className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 hover:shadow-md transition-shadow">
        <div className="flex items-center gap-3 mb-2 text-slate-500">
          <MapPin size={18} />
          <span className="text-sm font-medium">Total Points</span>
        </div>
        <div className="text-2xl font-bold text-slate-800">{stats.total}</div>
      </div>

      <div className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 hover:shadow-md transition-shadow">
        <div className="flex items-center gap-3 mb-2 text-slate-500">
          <Activity size={18} />
          <span className="text-sm font-medium">Duplicates</span>
        </div>
        <div className={`text-2xl font-bold ${stats.duplicates > 0 ? 'text-amber-500' : 'text-emerald-500'}`}>
          {stats.duplicates} <span className="text-sm font-normal text-slate-400">({percentDup}%)</span>
        </div>
      </div>

      <div className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 hover:shadow-md transition-shadow">
        <div className="flex items-center gap-3 mb-2 text-slate-500">
          <Clock size={18} />
          <span className="text-sm font-medium">Time Range</span>
        </div>
        <div className="text-sm font-semibold text-slate-800 break-words leading-tight">
            {stats.timeStart}<br/>
            <span className="text-slate-400 text-xs">to</span><br/>
            {stats.timeEnd}
        </div>
      </div>

      <div className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 hover:shadow-md transition-shadow">
        <div className="flex items-center gap-3 mb-2 text-slate-500">
          <Mountain size={18} />
          <span className="text-sm font-medium">Altitude (m)</span>
        </div>
        <div className="text-2xl font-bold text-slate-800">
            {stats.minAlt} <span className="text-sm text-slate-400 font-normal">-</span> {stats.maxAlt}
        </div>
      </div>
    </div>
  );
};
