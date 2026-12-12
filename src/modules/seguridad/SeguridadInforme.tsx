import { useMemo, useState } from 'react';
import './SeguridadInforme.css';

type Dato = { label: string; value: number; color?: string };
type Slide = { page: number; title: string; question?: string; note?: string; data?: Dato[]; group?: string; kind?: 'bars' | 'stacked' | 'scatter' | 'intro' | 'profile'; sourcePage?: number };

const palette = ['#1756a9','#e54b35','#13a67b','#c52b4c','#7a48b5','#e0a52d','#2684c7','#6d7884','#0f766e','#a44a73','#9ca3af'];
const evaluation: Dato[] = [
 {label:'Conectividad del transporte público',value:40},{label:'Tránsito',value:35},{label:'Cultura y deporte',value:34},{label:'Mantenimiento de espacios públicos',value:31},{label:'Limpieza y recolección',value:31},{label:'Educación',value:29},{label:'Estado de las calles',value:27},{label:'Salud',value:24},{label:'Obras públicas',value:24},{label:'Seguridad',value:9}
];
const priority: Dato[] = [
 {label:'Seguridad',value:67},{label:'Salud',value:14},{label:'Educación',value:6},{label:'Calles y veredas',value:5},{label:'Limpieza y residuos',value:3},{label:'Obra pública',value:2},{label:'Espacios públicos',value:1},{label:'Transporte público',value:1},{label:'Deporte y cultura',value:0},{label:'Tránsito',value:0},{label:'No sabe',value:2}
];
const problemsI: Dato[] = [
 {label:'Corrupción',value:32},{label:'Inseguridad',value:18},{label:'Desempleo',value:12},{label:'Pobreza',value:7},{label:'Bajos ingresos',value:7},{label:'Salud y educación',value:4},{label:'Inflación',value:3},{label:'Deuda externa',value:2},{label:'Falta de obra pública',value:1},{label:'Otra',value:12},{label:'No sabe',value:1}
];
const problemsII: Dato[] = [
 {label:'Inseguridad',value:41},{label:'Corrupción',value:12},{label:'Desocupación y falta de trabajo',value:8},{label:'Falta de cloacas y agua potable',value:4},{label:'Estado de calles y veredas',value:4},{label:'Hospitales y centros de salud',value:3},{label:'Servicios municipales',value:2},{label:'Estado de las escuelas',value:2},{label:'Transporte público',value:1},{label:'Iluminación en las calles',value:0},{label:'Otra',value:20},{label:'No sabe',value:2}
];
const safetyCompare: Dato[] = [
 {label:'Está mejor',value:4},{label:'Está igual de bien',value:4},{label:'Está igual de mal',value:26},{label:'Está peor',value:63},{label:'No sabe',value:2}
];
const responsibility: Dato[] = [
 {label:'Gobierno Nacional',value:9},{label:'Gobierno Provincial',value:27},{label:'Gobierno Municipal',value:18},{label:'Justicia y policía',value:39},{label:'Todos por igual',value:6},{label:'No sabe',value:2}
];
const narcotics: Dato[] = [
 {label:'Muy de acuerdo',value:56},{label:'Algo de acuerdo',value:23},{label:'Algo en desacuerdo',value:2},{label:'Muy en desacuerdo',value:6},{label:'No sabe',value:14}
];
const evaluationDetail: Dato[] = [
 {label:'Muy buena',value:1},{label:'Buena',value:8},{label:'Mala',value:21},{label:'Muy mala',value:68},{label:'No sabe',value:2}
];
const crossNote = 'Esta filmina presenta una apertura por segmentos (género, edad, estudios, nivel socioeconómico, estratos y cercanía partidaria). El PDF contiene el gráfico visual, pero no una tabla numérica legible con todos los porcentajes por segmento. Para no inventar cifras, el gráfico interactivo muestra el resultado general de la filmina asociada; el desglose por segmento queda identificado como referencia pendiente de transcripción.';
const slides: Slide[] = [
 {page:1,title:'Información general de La Matanza',group:'Perfil del distrito',kind:'profile',note:'Perfil de las personas encuestadas y cercanía partidaria.'},
 {page:2,title:'Áreas de gestión',group:'Separador de capítulo',kind:'intro',note:'Filmina de apertura del capítulo 05. No contiene indicadores ni porcentajes.'},
 {page:3,title:'Evaluación de las áreas de gestión',group:'Áreas de gestión',kind:'stacked',data:evaluation,note:'Porcentaje de evaluación positiva (muy buena + buena). El gráfico original también informa evaluación negativa y no sabe.'},
 {page:4,title:'Evaluación positiva por segmentos',group:'Áreas de gestión',data:evaluation,sourcePage:3,note:crossNote},
 {page:5,title:'Tema al que el gobierno municipal debe prestar mayor atención',group:'Áreas de gestión',data:priority,note:'Respuesta principal: el tema que debería recibir mayor atención.'},
 {page:6,title:'Prioridades por segmentos',group:'Áreas de gestión',data:priority,sourcePage:5,note:crossNote},
 {page:7,title:'Evaluación positiva y relevancia de las áreas',group:'Áreas de gestión',kind:'scatter',note:'Cruce entre prioridad del tema (eje horizontal) y evaluación positiva del área (eje vertical). Los valores se calculan con los porcentajes generales publicados en las filminas 3 y 5.'},
 {page:8,title:'Problemáticas principales I',group:'Situación actual',data:problemsI,note:'Principal problemática mencionada entre las opciones generales.'},
 {page:9,title:'Apertura de problemáticas I por segmentos',group:'Situación actual',data:problemsI,sourcePage:8,note:crossNote},
 {page:10,title:'Problemáticas principales II',group:'Situación actual',data:problemsII,note:'Principal problemática de La Matanza entre las opciones territoriales.'},
 {page:11,title:'Apertura de problemáticas II por segmentos',group:'Situación actual',data:problemsII,sourcePage:10,note:crossNote},
 {page:12,title:'Percepción sobre la seguridad',group:'Seguridad',data:safetyCompare,note:'Comparación de la seguridad actual con la situación de hace dos o tres años.'},
 {page:13,title:'Percepción de seguridad por segmentos',group:'Seguridad',data:safetyCompare,sourcePage:12,note:crossNote},
 {page:14,title:'Responsabilidad por la inseguridad',group:'Seguridad',data:responsibility,note:'Quiénes son señalados como principales responsables de la situación de inseguridad.'},
 {page:15,title:'Responsabilidad por segmentos',group:'Seguridad',data:responsibility,sourcePage:14,note:crossNote},
 {page:16,title:'Cruce: percepción de seguridad y responsables',group:'Seguridad',data:safetyCompare,sourcePage:12,note:'El cruce compara la percepción de seguridad con la atribución de responsabilidades. La filmina presenta barras apiladas por grupo, pero no todos los valores del cruce se pueden recuperar con precisión del texto del PDF. Se muestra el total general verificable.'},
 {page:17,title:'Acuerdo con la frase sobre vínculos políticos y narcotráfico',group:'Seguridad',data:narcotics,note:'Nivel de acuerdo con la afirmación textual presentada en la encuesta.'},
 {page:18,title:'Acuerdo con la frase por segmentos',group:'Seguridad',data:narcotics,sourcePage:17,note:crossNote},
 {page:19,title:'Evaluación municipal del área de seguridad por segmentos',group:'Seguridad',data:evaluationDetail,sourcePage:3,note:'La filmina muestra la apertura segmentada de la evaluación municipal sobre seguridad. El resultado general de referencia es 1% muy buena, 8% buena, 21% mala, 68% muy mala y 2% no sabe.'}
];

function Barras({ data, horizontal, selected, onSelect }: { data: Dato[]; horizontal: boolean; selected: string; onSelect: (label: string) => void }) {
 const max = Math.max(100, ...data.map(d=>d.value));
 if (horizontal) return <div className="seg-bars">{data.map((d,i)=><button type="button" key={d.label} className={selected===d.label?'seg-bar-row is-selected':'seg-bar-row'} onClick={()=>onSelect(d.label)} title={d.label+': '+d.value+'%'}>
   <span className="seg-bar-label">{d.label}</span><span className="seg-bar-track"><i style={{width:(d.value/max*100)+'%',background:d.color||palette[i%palette.length]}} /></span><b>{d.value}%</b>
 </button>)}</div>;
 return <div className="seg-columns">{data.map((d,i)=><button type="button" key={d.label} className={selected===d.label?'seg-column is-selected':'seg-column'} onClick={()=>onSelect(d.label)} title={d.label+': '+d.value+'%'}>
   <span className="seg-column-value">{d.value}%</span><span className="seg-column-track"><i style={{height:(d.value/max*100)+'%',background:d.color||palette[i%palette.length]}} /></span><span className="seg-column-label">{d.label}</span>
 </button>)}</div>;
}

function PerfilGeneral() {
 const [grupo,setGrupo]=useState('Edad');
 const groups:Record<string,Dato[]> = {
  'Género':[{label:'Mujeres',value:54},{label:'Hombres',value:46}],
  'Estudios':[{label:'Primario',value:16},{label:'Secundario',value:46},{label:'Superior',value:38}],
  'Edad':[{label:'16 a 23 años',value:17},{label:'24 a 29 años',value:11},{label:'30 a 44 años',value:26},{label:'45 a 59 años',value:25},{label:'60 a 74 años',value:15},{label:'Más de 75 años',value:5}],
  'Nivel socioeconómico':[{label:'Clase baja',value:39},{label:'Clase media baja',value:39},{label:'Clase media',value:18},{label:'Clase media alta',value:1},{label:'Clase alta',value:1},{label:'No sabe',value:2}],
  'Estratos':[{label:'La Matanza',value:17},{label:'Los Tapiales',value:26},{label:'Gregorio de Laferrere',value:31},{label:'Juan Manuel de Rosas',value:26}],
  'Cercanía partidaria':[{label:'Ninguno',value:33},{label:'Peronismo',value:21},{label:'La Libertad Avanza',value:16},{label:'Kirchnerismo',value:15},{label:'Izquierda',value:4},{label:'PRO',value:2},{label:'Radicalismo',value:1},{label:'A otro',value:2},{label:'No sabe',value:5}]
 };
 return <div className="seg-profile">
  <div className="seg-profile-tabs">{Object.keys(groups).map(g=><button type="button" className={grupo===g?'active':''} key={g} onClick={()=>setGrupo(g)}>{g}</button>)}</div>
  <Barras data={groups[grupo]} horizontal selected="" onSelect={()=>{}} />
 </div>;
}

export default function SeguridadInforme({ onBack }: { onBack: () => void }) {
 const [active,setActive]=useState(1);
 const [view,setView]=useState<'horizontal'|'columns'>('horizontal');
 const [selected,setSelected]=useState('');
 const [showNote,setShowNote]=useState(true);
 const slide=slides.find(s=>s.page===active)!;
 const data=useMemo(()=>slide.data||[],[slide]);
 const ordered=useMemo(()=>[...data],[data]);
 const groups=[...new Set(slides.map(s=>s.group))];
 return <section className="seguridad-informe">
  <header className="seguridad-report-header">
   <button className="seg-back" onClick={onBack}>← Volver a Información sobre La Matanza</button>
   <span className="seg-kicker">OBSERVATORIO · LA MATANZA · JUNIO 2026</span>
   <h1>Seguridad y opinión pública</h1>
   <p>Encuesta de opinión pública · Junio 2026 · Consulta interactiva de las 19 filminas del informe.</p>
   <div className="seg-disclaimer">Fuente: presentación «La Matanza, Seguridad, Junio 2026». Los porcentajes se reproducen según el documento original. No difundir el material sin autorización previa.</div>
  </header>
  <div className="seg-report-layout">
   <aside className="seg-slide-index">
    <div className="seg-index-title"><b>Filminas</b><span>19 páginas</span></div>
    {groups.map(g=><div className="seg-index-group" key={g}><small>{g}</small>{slides.filter(s=>s.group===g).map(s=><button type="button" key={s.page} className={active===s.page?'active':''} onClick={()=>{setActive(s.page);setSelected('');}}><span>{String(s.page).padStart(2,'0')}</span>{s.title}</button>)}</div>)}
   </aside>
   <article className="seg-slide-content">
    <div className="seg-slide-topline"><span>FILMINA {String(slide.page).padStart(2,'0')} / 19</span><span>{slide.group}</span></div>
    <h2>{slide.title}</h2>
    {slide.question&&<p>{slide.question}</p>}
    {slide.kind==='intro'?<div className="seg-intro-panel"><span>05.</span><h3>Áreas de gestión</h3><p>Comienza el bloque de evaluación de las áreas de gestión municipal.</p><button onClick={()=>setActive(3)}>Ver resultados del capítulo →</button></div>:<>
     {slide.kind==='profile'?<PerfilGeneral/>:slide.kind==='scatter'?<div className="seg-scatter"><div className="seg-scatter-y">Evaluación positiva</div><div className="seg-scatter-area">{evaluation.map((d,i)=>{const p=priority.find(x=>x.label.toLowerCase().startsWith(d.label.split(' ')[0].toLowerCase()))?.value ?? (d.label==='Mantenimiento de espacios públicos'?1:d.label==='Limpieza y recolección'?3:d.label==='Obras públicas'?2:d.label==='Conectividad del transporte público'?1:d.label==='Cultura y deporte'?0:0);return <button key={d.label} title={d.label+': prioridad '+p+'%, evaluación positiva '+d.value+'%'} style={{left:(p/70*94+3)+'%',bottom:(d.value/100*88+4)+'%',background:palette[i%palette.length]}} onClick={()=>setSelected(d.label)} className={selected===d.label?'chosen':''}><i/><span>{d.label}</span></button>})}</div><div className="seg-scatter-x">Prioridad del tema →</div></div>:<div className="seg-chart-panel">
      <div className="seg-chart-toolbar"><span>{slide.sourcePage?'Resultado general de referencia · filmina '+slide.sourcePage:'Resultados publicados'}</span><div><button className={view==='horizontal'?'active':''} onClick={()=>setView('horizontal')}>Barras</button><button className={view==='columns'?'active':''} onClick={()=>setView('columns')}>Columnas</button></div></div>
      {slide.kind==='stacked'?<div className="seg-evaluation-table">
       <div className="seg-eval-legend">{['Muy buena','Buena','Mala','Muy mala','No sabe'].map((label,j)=><span key={label}><i style={{background:['#159b79','#00b98b','#f04432','#c32645','#b8b8b8'][j]}} />{label}</span>)}</div>
       {view==='horizontal'?<>
        <div className="seg-eval-head"><span>Área de gestión</span><span>Distribución de respuestas</span><span>Positiva</span><span>Negativa</span><span>Balance</span></div>
        {evaluation.map((d,i)=>{const original=[[7,33,27,28,6],[3,32,31,31,4],[4,30,24,23,19],[4,27,32,35,2],[4,27,29,39,2],[3,26,24,39,7],[3,24,26,47,0],[2,22,28,39,9],[2,22,30,42,4],[1,8,21,68,2]][i];const totals=[[40,55,-15],[35,62,-27],[34,47,-13],[31,67,-36],[31,68,-37],[29,63,-34],[27,73,-46],[24,67,-43],[24,72,-48],[9,89,-80]][i];return <div className="seg-eval-row" key={d.label}><b>{d.label}</b><div className="seg-stack">{original.map((v,j)=><i key={j} title={['Muy buena','Buena','Mala','Muy mala','No sabe'][j]+': '+v+'%'} style={{width:v+'%',background:['#159b79','#00b98b','#f04432','#c32645','#b8b8b8'][j]}} />)}</div><strong className="seg-total-positive"><small>+</small>{totals[0]}%</strong><strong className="seg-total-negative"><small>−</small>{totals[1]}%</strong><strong className="seg-total-balance"><small>↔</small>{totals[2]}%</strong></div>})}
       </>:<div className="seg-eval-columns">{evaluation.map((d,i)=>{const original=[[7,33,27,28,6],[3,32,31,31,4],[4,30,24,23,19],[4,27,32,35,2],[4,27,29,39,2],[3,26,24,39,7],[3,24,26,47,0],[2,22,28,39,9],[2,22,30,42,4],[1,8,21,68,2]][i];const totals=[[40,55,-15],[35,62,-27],[34,47,-13],[31,67,-36],[31,68,-37],[29,63,-34],[27,73,-46],[24,67,-43],[24,72,-48],[9,89,-80]][i];return <div className="seg-eval-column" key={d.label}><div className="seg-eval-column-bar">{original.map((v,j)=><i key={j} title={['Muy buena','Buena','Mala','Muy mala','No sabe'][j]+': '+v+'%'} style={{height:v+'%',background:['#159b79','#00b98b','#f04432','#c32645','#b8b8b8'][j]}} />)}</div><b>{d.label}</b><div className="seg-eval-column-totals"><span>+ {totals[0]}%</span><span>− {totals[1]}%</span><span>↔ {totals[2]}%</span></div></div>})}</div>}
       <small className="seg-eval-footnote">Positiva = muy buena + buena. Negativa = mala + muy mala. Balance = positiva − negativa.</small></div>:<Barras data={ordered} horizontal={view==='horizontal'} selected={selected} onSelect={setSelected}/>}


     </div>}
    </>}
    {slide.note&&<div className="seg-source-note"><button onClick={()=>setShowNote(!showNote)}>{showNote?'Ocultar':'Ver'} nota metodológica</button>{showNote&&<p>{slide.note}</p>}</div>}
    {selected&&<div className="seg-selected-detail"><b>{selected}</b><span>{data.find(d=>d.label===selected)?.value ?? ''}% · Selección del gráfico</span><button onClick={()=>setSelected('')}>Quitar selección</button></div>}
    <div className="seg-slide-pagination"><button disabled={active===1} onClick={()=>{setActive(active-1);setSelected('')}}>← Anterior</button><span>{active} de 19</span><button disabled={active===19} onClick={()=>{setActive(active+1);setSelected('')}}>Siguiente →</button></div>
   </article>
  </div>
 </section>;
}
