import {useQuery} from '@tanstack/react-query';
import dictionaryUrl from './kanji-meanings.json?url';
import {wordKanji} from './kanji';
import {QueryError} from './query-error';

async function loadDictionary():Promise<Record<string,string>> {
 const response=await fetch(dictionaryUrl);
 if(!response.ok)throw new Error('Could not load the kanji dictionary.');
 return response.json();
}

export function WordKanji({surface}:{surface:string}) {
 const glyphs=wordKanji(surface);
 const dictionary=useQuery({
  queryKey:['kanji-dictionary',dictionaryUrl],
  queryFn:loadDictionary,
  enabled:glyphs.size>0,
  staleTime:Infinity,
  gcTime:Infinity,
  networkMode:'always', // The PWA precaches this asset for offline reading.
 });

 if(!glyphs.size)return null;
 return <section className="word-section word-kanji" aria-label="Kanji">
  <h3>Kanji</h3>
  {dictionary.data?<dl>{Array.from(glyphs,([character,glyph])=>
   <div key={character}>
    <dt lang="ja">{glyph}</dt>
    <dd>{dictionary.data[character]??dictionary.data[character.normalize('NFC')]??'No English meaning available.'}</dd>
   </div>
  )}</dl>:dictionary.isError?
   <QueryError message="Could not load kanji meanings." retry={()=>void dictionary.refetch()} retrying={dictionary.isFetching}/>:
   <p role="status">Loading kanji meanings…</p>}
 </section>;
}
