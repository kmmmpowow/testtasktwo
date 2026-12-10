import type {Adaptation,AppState,Fact,Question,Quiz,QuizKind,TopicMaterial} from './types';
export const STORE='quizfoundry-state-v1';
export const kinds:QuizKind[]=['classic','visual','myth','timeline','deep'];
export const kindNames:Record<QuizKind,string>={classic:'Классическая викторина',visual:'Угадай по изображению',myth:'Правда или миф',timeline:'Хронология',deep:'Глубокое погружение'};
export const initialAdaptation=():Adaptation=>({difficulty:1,formatWeights:{classic:1,visual:1,myth:1,timeline:1,deep:1},popularityThreshold:10000,log:['Профиль адаптации создан. Ожидаются первые результаты.'],runs:0,lastAccuracy:null});
export const initialState=():AppState=>({topics:[],selectedTopicId:null,materials:{},quizzes:[],history:[],adaptation:initialAdaptation(),apiKey:'',generationMode:'local',llmProvider:'openrouter',mode:'editor'});
export function loadState():AppState{try{const raw=localStorage.getItem(STORE);if(!raw)return initialState();const s=JSON.parse(raw) as AppState;return {...initialState(),...s,adaptation:{...initialAdaptation(),...s.adaptation,formatWeights:{...initialAdaptation().formatWeights,...s.adaptation?.formatWeights}}};}catch{return initialState();}}
export function saveState(s:AppState){localStorage.setItem(STORE,JSON.stringify(s));}
const id=()=>crypto.randomUUID();
function clean(s:string){return s.replace(/\[[^\]]+\]/g,'').replace(/\s+/g,' ').trim();}
function pickFacts(facts:Fact[],n:number){return [...facts].sort((a,b)=>scoreFact(b)-scoreFact(a)).slice(0,n);}
function scoreFact(f:Fact){return Math.min(f.quote.length,260)+( /\d/.test(f.quote)?45:0)+( /\b(was|were|is|are|born|founded|created|became|located|изобр|основан|родил|составля|явля|стал|находится)/i.test(f.quote)?30:0);}
function makeQuestion(f:Fact,kind:QuizKind,index:number,all:Fact[],difficulty:number):Question{
 const quote=clean(f.quote);const num=quote.match(/\b\d[\d,.%]*\b/)?.[0];
 const subject=quote.split(/[,:;]/)[0].slice(0,90);
 let prompt='',options=['Верно','Неверно','Невозможно определить','В источнике не указано'],answer=0;
 if(kind==='classic'){prompt=`Какое утверждение соответствует материалу «${f.sourceTitle}»?`;const short=quote.length>150?quote.slice(0,147)+'…':quote;options=[short,`В материале утверждается противоположное: ${short.slice(0,85)}…`,`В материале говорится о другом периоде: ${short.slice(0,75)}…`,`Материал не содержит этой информации`];answer=0;}
 if(kind==='visual'){prompt=`Какой факт связан с изображённой темой «${f.sourceTitle}»?`;options=[quote.length>110?quote.slice(0,107)+'…':quote,'Это изображение относится к другой теме','В статье не приводится такой факт','Утверждение противоречит статье'];answer=0;}
 if(kind==='myth'){prompt=`Правда или миф: ${quote}`;options=['Верно','Неверно'];answer=0;}
 if(kind==='timeline'){prompt=`Какое событие или дата упоминается в этом фрагменте?`;options=[num?`Указанное значение: ${num}`:quote.slice(0,100),`Другая дата или значение`,`В источнике нет даты или числа`,`Это предположение автора`];answer=0;}
 if(kind==='deep'){prompt=`Какой вывод непосредственно подтверждается приведённым источником?`;options=[quote.length>125?quote.slice(0,122)+'…':quote,`Источник сообщает обратное`,`Это распространённая версия, не подтверждённая фрагментом`,`В тексте нет достаточных сведений`];answer=0;}
 return {id:id(),kind,prompt,options,answer,explanation:`Источник сообщает: «${quote}». Ответ сверяется с исходным фрагментом, а не с догадкой генератора.`,factId:f.id,image:kind==='visual'?(f.image||null):null,difficulty:Math.max(.5,Math.min(2,difficulty)),status:'draft',order:subject};
}
export function generateQuizzes(material:TopicMaterial,difficulty:number,weights:Record<QuizKind,number>,existing:Quiz[]):Quiz[]{
 const facts=pickFacts(material.facts,Math.max(10,material.facts.length));
 if(facts.length<2)throw new Error('Недостаточно извлечённых фактов. Выберите другую тему или повторите загрузку источника.');
 return kinds.map((kind,index)=>{const prior=existing.find(q=>q.topicId===material.topic.id&&q.kind===kind);const protectedQuestions=prior?.questions.filter(q=>q.status==='reviewed')||[];const count=Math.max(2,Math.min(5,Math.round(3*weights[kind])));const generated=Array.from({length:count},(_,i)=>makeQuestion(facts[(index*2+i)%facts.length],kind,index,facts,difficulty));
 // Reviewed questions survive regeneration and remain first; draft questions are replaced.
 const questions=[...protectedQuestions,...generated].slice(0,7);return {id:prior?.id||id(),topicId:material.topic.id,title:kindNames[kind],subtitle:`${material.topic.title} · ${facts.length} фактов в базе`,kind,status:protectedQuestions.length?'reviewed':'draft',questions,cover:material.image,updatedAt:new Date().toISOString()};});
}
export function updateAdaptation(a:Adaptation,accuracy:number,quizTitle:string):Adaptation{let difficulty=a.difficulty;let message=`Игрок прошёл «${quizTitle}» на ${Math.round(accuracy*100)}%. `;if(accuracy>.8){difficulty=Math.min(2,+(difficulty*1.25).toFixed(2));message+=`Сложность повышена: ${a.difficulty.toFixed(2)} → ${difficulty.toFixed(2)}.`;}else if(accuracy<.4){difficulty=Math.max(.5,+(difficulty*.75).toFixed(2));message+=`Сложность снижена: ${a.difficulty.toFixed(2)} → ${difficulty.toFixed(2)}. Добавится больше визуальных подсказок.`;}else message+='Сложность оставлена без изменений.';return {...a,difficulty,runs:a.runs+1,lastAccuracy:accuracy,log:[message,...a.log].slice(0,30)};}
export function editorFeedback(a:Adaptation,kind:QuizKind,action:'rewrite'|'remove'|'approve'):Adaptation{if(action==='approve')return {...a,log:[`Редактор подтвердил формат «${kindNames[kind]}».`,...a.log].slice(0,30)};const next={...a.formatWeights,[kind]:Math.max(.2,+(a.formatWeights[kind]-.15).toFixed(2))};return {...a,formatWeights:next,log:[`Редактор ${action==='remove'?'удалил':'переписал'} вопрос формата «${kindNames[kind]}» → вес ${next[kind].toFixed(2)}.`,...a.log].slice(0,30)};}
export function factFor(q:Question,facts:Fact[]){return facts.find(f=>f.id===q.factId);}
