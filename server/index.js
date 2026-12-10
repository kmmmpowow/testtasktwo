import express from 'express';
import cors from 'cors';

const app = express();
app.use(cors());
app.use(express.json({limit:'1mb'}));
const PORT = process.env.PORT || 8787;
const UA = {'User-Agent':'QuizFoundry/1.0 (educational quiz research prototype)'};
const day = (offset=0) => { const d=new Date(); d.setUTCDate(d.getUTCDate()-offset); return `${d.getUTCFullYear()}/${String(d.getUTCMonth()+1).padStart(2,'0')}/${String(d.getUTCDate()).padStart(2,'0')}`; };
async function getJson(url){const r=await fetch(url,{headers:UA,signal:AbortSignal.timeout(12000)});if(!r.ok)throw new Error(`Внешний источник ответил ${r.status}`);return r.json();}
app.get('/api/health',(_req,res)=>res.json({ok:true,service:'quizfoundry-api'}));
app.get('/api/trends',async(_req,res)=>{
 try{
  const [a,b]=await Promise.all([getJson(`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/${day(1)}`),getJson(`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/${day(2)}`)]);
  const prev=new Map((b.items?.[0]?.articles||[]).map(x=>[x.article,x.views]));
  const excluded=new Set(['Main_Page','Special:Search','Wikipedia:About','-','404.php']);
  const items=(a.items?.[0]?.articles||[]).filter(x=>!excluded.has(x.article)&&!x.article.startsWith('Special:')).slice(0,35).map(x=>{const before=prev.get(x.article)||0;const growth=before?Math.round((x.views-before)/before*100):null;return {title:x.article.replaceAll('_',' '),views:x.views,previousViews:before,growth,source:'Wikimedia Pageviews',url:`https://en.wikipedia.org/wiki/${encodeURIComponent(x.article)}`,reason:growth===null?`${x.views.toLocaleString('ru-RU')} просмотров за сутки`:`${growth>=0?'+':''}${growth}% к предыдущему дню · ${x.views.toLocaleString('ru-RU')} просмотров`};});
  res.json({items,updatedAt:new Date().toISOString(),period:day(1),source:'Wikimedia Pageviews'});
 }catch(e){res.status(502).json({error:'Не удалось загрузить тренды Wikimedia',detail:e.message,stage:'sources'});}
});
app.get('/api/topic/:title',async(req,res)=>{
 try{
  const title=req.params.title;
  const url=`https://en.wikipedia.org/w/api.php?action=query&format=json&prop=extracts|pageimages|info&inprop=url&exintro=1&explaintext=1&exchars=9000&piprop=thumbnail&pithumbsize=1000&titles=${encodeURIComponent(title)}&origin=*`;
  const data=await getJson(url);const page=Object.values(data.query?.pages||{})[0];
  if(!page||page.missing!==undefined) return res.status(404).json({error:'Статья не найдена',stage:'extract'});
  const extract=page.extract||'';
  const sentences=extract.match(/[^.!?]+[.!?]+/g)||[extract];
  const facts=sentences.map((s,i)=>({id:`fact-${i}`,quote:s.trim(),sourceTitle:page.title,url:page.fullurl||`https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`})).filter(x=>x.quote.length>45).slice(0,24);
  res.json({title:page.title,extract,facts,image:page.thumbnail?.source||null,url:page.fullurl||`https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,source:'Wikipedia',updatedAt:new Date().toISOString()});
 }catch(e){res.status(502).json({error:'Не удалось извлечь материал статьи',detail:e.message,stage:'extract'});}
});
app.post('/api/generate',async(req,res)=>{
 try{
  const {provider='openrouter',apiKey,material,difficulty=1}=req.body||{};
  if(!apiKey||!material?.facts?.length) return res.status(400).json({error:'Нужен API-ключ и список фактов',stage:'generation'});
  const endpoint=provider==='groq'?'https://api.groq.com/openai/v1/chat/completions':'https://openrouter.ai/api/v1/chat/completions';
  const model=provider==='groq'?'llama-3.3-70b-versatile':'openrouter/free';
  const factPack=material.facts.slice(0,22).map((f,i)=>({factIndex:i,quote:f.quote,url:f.url}));
  const system=`Ты редактор викторин. Создай ровно пять квизов с типами classic, visual, myth, timeline, deep. Верни только JSON-массив объектов {kind,questions:[{factIndex,prompt,options,answer,explanation,difficulty}]}. Для каждого вопроса используй только факт из переданного массива. factIndex обязан ссылаться на него. Не придумывай внешние сведения. Для classic/visual/deep options — 4 строки, answer — индекс 0..3; myth options — ["Верно","Неверно"], answer 0 или 1. Вопросы на русском. visual допустим только если у материала есть image; иначе всё равно сформируй текстовый вопрос и не выдумывай изображение. Не добавляй markdown.`;
  const body={model,messages:[{role:'system',content:system},{role:'user',content:JSON.stringify({topic:material.topic?.title,imageAvailable:!!material.image,difficulty,facts:factPack})}],temperature:0.35};
  const r=await fetch(endpoint,{method:'POST',headers:{'Authorization':`Bearer ${apiKey}`,'Content-Type':'application/json','HTTP-Referer':'http://localhost:5173','X-Title':'QuizFoundry'},body:JSON.stringify(body),signal:AbortSignal.timeout(45000)});
  const data=await r.json();if(!r.ok)throw new Error(data.error?.message||`LLM API вернул ${r.status}`);
  let content=data.choices?.[0]?.message?.content||'';content=content.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  const parsed=JSON.parse(content);if(!Array.isArray(parsed))throw new Error('LLM вернул ответ не в формате JSON-массива');
  const valid=parsed.filter(q=>['classic','visual','myth','timeline','deep'].includes(q.kind)&&Array.isArray(q.questions));
  if(valid.length<5)throw new Error('LLM не вернул все пять форматов');
  res.json({quizzes:valid.slice(0,5),model});
 }catch(e){res.status(502).json({error:'Ошибка генерации через LLM',detail:e.message,stage:'generation'});}
});
app.listen(PORT,()=>console.log(`QuizFoundry API: http://localhost:${PORT}`));
