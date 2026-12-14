// The browser's numbering maps only to the visible batch. A model can never
// change selection, source data, or references beyond the displayed import.
export const batchSize=4
export const roles=['Original','Referenz','Entwurf','Archiv','Unklar']
export function readBatch(raw,start,assets) {
  if(typeof raw!=='string'||raw.length>100000) throw Error('Bitte gib eine kurze Auswertung ein.')
  let obj
  try {obj=JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))}
  catch {throw Error('Das JSON ist unvollständig. Prüfe Anführungszeichen und Klammern.')}
  const check=(s,max)=>typeof s==='string' && !!s.trim() && s.length<=max
  if(!check(obj?.brand,180)||!check(obj?.summary,5000))throw Error('Ergänze Marke und Zusammenfassung.')
  const group=assets.slice(start,start+batchSize)
  if(!group.length||!Array.isArray(obj.assets)||obj.assets.length!==group.length)throw Error('Trage genau die '+group.length+' sichtbaren Elemente ein.')
  const list=group.map((a,i)=>{
    const nr=start+i+1
    const row=obj.assets.find(o=>o?.nr===nr)
    if(!row||!check(row.category,120)||!roles.includes(row.role)||!check(row.reason,1400)||!Array.isArray(row.tags)||row.tags.length>24||!row.tags.every(t=>check(t,96)))throw Error('Prüfe Nummer, Kategorie, Rolle, Begründung und Tags bei Element '+nr+'.')
    const {category,role,reason,tags}=row
    return {id:a.id,category,role,reason,tags}
  })
  return {brand:obj.brand,summary:obj.summary,assets:list}
}
