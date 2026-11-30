// Keep the selected glyph, including any variation selector, for display. Use
// the underlying ideograph for deduplication and dictionary lookup.
export function wordKanji(surface:string):Map<string,string> {
 const glyphs=new Map<string,string>();
 for(const match of surface.matchAll(/([\p{Unified_Ideograph}\uF900-\uFAFF\u{2F800}-\u{2FA1F}〇])\p{Variation_Selector}*/gu)){
  const character=match[1];
  if(!glyphs.has(character))glyphs.set(character,match[0]);
 }
 return glyphs;
}
