// Compare the most frequent swatches in OKLab. Neutral backgrounds should not
// overwhelm a stronger shared accent, and small accents alone should not win.
function lab(hex) {
  const [r,g,b] = hex.slice(1).match(/../g).map(s => {
    const n=parseInt(s,16)/255
    return n <= .04045 ? n/12.92 : ((n+.055)/1.055)**2.4
  })
  const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b)
  const m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b)
  const s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b)
  const a=1.9779984951*l-2.428592205*m+.4505937099*s
  const b2=.0259040371*l+.7827717662*m-.808675766*s
  return {x:.2104542553*l+.793617785*m-.0040720468*s,a,b:b2,sat:Math.hypot(a,b2)}
}
function affinity(left,right) {
  let total=0, weights=0
  for(const [i,p] of left.entries()){
    let best=0
    const weight=(.13+Math.min(1,p.sat*10))/(1+.28*i)
    for (const q of right) {
      const d2=(p.a-q.a)**2+(p.b-q.b)**2+.68*(p.x-q.x)**2
      best=Math.max(best,Math.exp(-d2/.018))
    }
    total+=weight*best
    weights+=weight
  }
  return total/weights
}
export function relatedAssets(assets,chosen) {
  const rows=assets.filter(a=>a.colors?.length).map(a=>({a,p:a.colors.map(lab)}))
  const refs=rows.filter(({a})=>chosen.has(a.id))
  if (!refs.length) return []
  const result=[]
  for(const {a,p} of rows) {
    if(chosen.has(a.id)) continue
    let best=0
    for(const ref of refs) {
      const score=Math.sqrt(affinity(p,ref.p)*affinity(ref.p,p))
      best=Math.max(best,score)
    }
    if(best>=.36) result.push({a,score:best})
  }
  return result.sort((l,r)=>r.score-l.score).map(row=>row.a)
}
