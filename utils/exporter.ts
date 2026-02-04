import { GPSPoint } from '../types';

export const downloadFile = (content: string, filename: string, mimeType: string) => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

export const generateKML = (data: GPSPoint[], groups: Map<string, string>, selectedColumns: Set<string>) => {
  let kmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>GPS Data Export</name>
    <Style id="redIcon">
      <IconStyle><color>ff0000ff</color><scale>1.2</scale><Icon><href>http://maps.google.com/mapfiles/ms/icons/red-dot.png</href></Icon></IconStyle>
    </Style>
    <Style id="lineStyle">
        <LineStyle><color>ff00ffff</color><width>4</width></LineStyle>
    </Style>`;

  // Dynamic styles for duplicate groups
  groups.forEach((color, key) => {
     // KML color is AABBGGRR, incoming is #RRGGBB. 
     // For simplicity we just map #RRGGBB to ffBBGGRR roughly or just use the hex
     const hex = color.replace('#', '');
     const r = hex.substring(0,2);
     const g = hex.substring(2,4);
     const b = hex.substring(4,6);
     const kmlColor = `ff${b}${g}${r}`; // Alpha + BGR

     const styleId = 'dup_' + key.replace(/[.,]/g, '_');
     kmlContent += `
    <Style id="${styleId}">
      <IconStyle><color>${kmlColor}</color><scale>1.2</scale><Icon><href>http://maps.google.com/mapfiles/ms/icons/white-dot.png</href></Icon></IconStyle>
    </Style>`;
  });

  data.forEach(point => {
    let styleUrl = '#redIcon';
    if (point.isDuplicate && point.duplicateGroupKey) {
       styleUrl = '#dup_' + point.duplicateGroupKey.replace(/[.,]/g, '_');
    }

    let description = '<table>';
    selectedColumns.forEach(col => {
       const val = point.allAttributes[col] || (point as any)[col] || '';
       description += `<tr><td><b>${col}</b></td><td>${val}</td></tr>`;
    });
    description += '</table>';

    kmlContent += `
    <Placemark>
      <name>#${point.index}</name>
      <description><![CDATA[${description}]]></description>
      <styleUrl>${styleUrl}</styleUrl>
      <Point><coordinates>${point.longitude},${point.latitude},${point.altitude}</coordinates></Point>
    </Placemark>`;
  });

  if (data.length > 1) {
      kmlContent += `
    <Placemark>
      <name>Path</name>
      <styleUrl>#lineStyle</styleUrl>
      <LineString>
        <coordinates>${data.map(p => `${p.longitude},${p.latitude},${p.altitude}`).join(' ')}</coordinates>
      </LineString>
    </Placemark>`;
  }

  kmlContent += `</Document></kml>`;
  
  downloadFile(kmlContent, `gps_export_${Date.now()}.kml`, 'application/vnd.google-earth.kml+xml');
};

export const generateCSV = (data: GPSPoint[], columns: string[]) => {
    // Add BOM for Excel UTF-8 compatibility
    let csvContent = '\uFEFF' + columns.join(',') + "\r\n";
    
    data.forEach(point => {
        const row = columns.map(col => {
            let val = '';
            if (col === 'index') return point.index;
            if (col === 'isDuplicate') return point.isDuplicate ? 'Yes' : 'No';
            
            // Try explicit property first, then attributes
            if ((point as any)[col] !== undefined && typeof (point as any)[col] !== 'object') {
                val = (point as any)[col];
            } else if (point.allAttributes[col]) {
                val = point.allAttributes[col];
            }
            return `"${String(val).replace(/"/g, '""')}"`;
        });
        csvContent += row.join(',') + "\r\n";
    });

    downloadFile(csvContent, `gps_export_${Date.now()}.csv`, 'text/csv;charset=utf-8');
};
