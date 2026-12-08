const tables=['meta','events','cloud_jobs','cloud_scans'];
export function exportState(sql,bot){
 return {version:1,bot,tables:Object.fromEntries(tables.map(name=>{
  const info=[...sql.exec(`PRAGMA table_info(${name})`)];const columns=info.map(row=>row.name);
  const order=info.filter(row=>row.pk).sort((a,b)=>a.pk-b.pk).map(row=>`"${row.name}"`).join(',');
  return [name,{columns,rows:[...sql.exec(`SELECT * FROM ${name} ORDER BY ${order}`)].map(row=>columns.map(c=>row[c]))}];
 }))};
}
export function importState(sql,bot,snapshot){
 if(snapshot?.version!==1||snapshot.bot!==bot)throw new Error('Wrong bot snapshot');
 const state=JSON.parse(sql.exec('SELECT json FROM meta WHERE id=1').one().json);
 if(state.controller||state.snapshot||tables.slice(1).some(name=>sql.exec(`SELECT COUNT(*) AS n FROM ${name}`).one().n))throw new Error('Destination not empty');
 const meta=snapshot.tables?.meta;
 if(!meta||meta.rows.length!==1||meta.rows[0][0]!==1)throw new Error('Invalid metadata');
 const imported=JSON.parse(meta.rows[0][1]);
 if(imported.bot!==bot||!imported.frozen||imported.controller!=='cloudflare')throw new Error('Source must be frozen');
 for(const name of tables){
  const table=snapshot.tables[name],columns=[...sql.exec(`PRAGMA table_info(${name})`)].map(row=>row.name);
  if(!table||JSON.stringify(table.columns)!==JSON.stringify(columns)||!Array.isArray(table.rows))throw new Error('Invalid schema');
  if(name==='meta')sql.exec('DELETE FROM meta');
  const insert=`INSERT INTO ${name} (${columns.map(c=>`"${c}"`).join(',')}) VALUES (${columns.map(()=>'?').join(',')})`;
  for(const row of table.rows){
   if(!Array.isArray(row)||row.length!==columns.length||row.some(v=>v!==null&&typeof v!=='string'&&(typeof v!=='number'||!Number.isFinite(v))))throw new Error('Invalid row');
   sql.exec(insert,...row);
  }
 }
}
