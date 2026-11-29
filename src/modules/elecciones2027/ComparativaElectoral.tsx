import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import './comparativaElectoral.css';

type Resultado = {
  anio: number;
  circuito: string;
  categoria: string;
  espacio_clave: string;
  partido_nombre: string;
  partido_color: string;
  votos: number;
  porcentaje: number;
  fuente?: string | null;
  verificado?: boolean;
};

type Banca = {
  anio: number;
  organismo: string;
  espacio_clave: string;
  partido_nombre: string;
  partido_color: string;
  bancas: number;
  total_bancas: number;
  fuente?: string | null;
  verificado?: boolean;
};

type Actual = {
  circuito: string;
  espacio_clave: string;
  partido_nombre: string;
  partido_color: string;
  votos: number;
  porcentaje: number;
};

type Props = { resultados2027: Actual[] };

const numero = (n: number) => new Intl.NumberFormat('es-AR').format(n);
const variacion = (actual: number, anterior: number) => actual - anterior;

function Hemiciclo({ bancas, total, animKey }: { bancas: Banca[]; total: number; animKey: number }) {
  const dots = useMemo(() => {
    const puntos: Array<{ x: number; y: number; color: string; key: string }> = [];
    const radios = [10, 16, 22, 28, 34];
    const centroX = 180;
    const baseY = 156;
    const espacio = total > 45 ? 7 : total > 30 ? 8 : 10;
    let index = 0;
    for (const radio of radios) {
      const arco = Math.PI * radio / radios[4];
      const cantidad = Math.max(1, Math.round(arco * radios[4] / espacio));
      for (let i = 0; i < cantidad; i++) {
        const angulo = Math.PI + (Math.PI * (i + 0.5)) / cantidad;
        puntos.push({ x: centroX + Math.cos(angulo) * radio * 3.15, y: baseY + Math.sin(angulo) * radio * 2.25, color: '#d8dee8', key: `s${index++}` });
      }
    }
    const cantidadReal = Math.max(total, puntos.length);
    const colores = bancas.flatMap((b) => Array.from({ length: Math.max(0, b.bancas) }, () => b.partido_color));
    return puntos.slice(0, cantidadReal).map((p, i) => ({ ...p, color: colores[i] || '#d8dee8' }));
  }, [bancas, total]);

  return (
    <svg className="ce-hemicycle" viewBox="0 0 360 180" role="img" aria-label={`Distribución de ${total} bancas`}>
      <path d="M 36 156 A 144 144 0 0 1 324 156" fill="none" stroke="#e8edf3" strokeWidth="1.5" />
      {dots.map((dot, i) => <circle key={dot.key} className="ce-seat" style={{ animationDelay: `${Math.min(i * 9, 900)}ms` }} cx={dot.x} cy={dot.y} r="4.7" fill={dot.color} />)}
      <text x="180" y="151" textAnchor="middle" className="ce-seat-total">{bancas.reduce((s, b) => s + b.bancas, 0) || '—'}</text>
      <text x="180" y="166" textAnchor="middle" className="ce-seat-caption">BANCAS ASIGNADAS</text>
    </svg>
  );
}

export default function ComparativaElectoral({ resultados2027 }: Props) {
  const [anio, setAnio] = useState<2023 | 2027>(2027);
  const [circuito, setCircuito] = useState('TOTAL');
  const [categoria, setCategoria] = useState('concejales');
  const [organismo, setOrganismo] = useState('concejo_deliberante');
  const [historicos, setHistoricos] = useState<Resultado[]>([]);
  const [bancas, setBancas] = useState<Banca[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let vivo = true;
    (async () => {
      setCargando(true);
      setError('');
      const [r, b] = await Promise.all([
        supabase.from('elecciones_resultados_comparativos').select('anio,circuito,categoria,espacio_clave,partido_nombre,partido_color,votos,porcentaje,fuente,verificado').in('anio', [2023, 2027]),
        supabase.from('elecciones_bancas_comparativas').select('anio,organismo,espacio_clave,partido_nombre,partido_color,bancas,total_bancas,fuente,verificado').in('anio', [2023, 2027]),
      ]);
      if (!vivo) return;
      if (r.error || b.error) setError('No se pudieron consultar todos los datos comparativos. Verificá la conexión y los permisos de las tablas.');
      setHistoricos((r.data || []) as Resultado[]);
      setBancas((b.data || []) as Banca[]);
      setCargando(false);
    })();
    return () => { vivo = false; };
  }, []);

  const circuitos = useMemo(() => Array.from(new Set(['TOTAL', ...resultados2027.map((r) => r.circuito), ...historicos.map((r) => r.circuito)]))
    .sort((a, b) => a === 'TOTAL' ? -1 : b === 'TOTAL' ? 1 : a.localeCompare(b, 'es', { numeric: true })), [resultados2027, historicos]);

  const actuales = useMemo(() => {
    const filas = resultados2027.filter((r) => circuito === 'TOTAL' ? r.circuito === 'TOTAL' : r.circuito === circuito);
    return filas.filter((r) => categoria === 'concejales' || r.circuito === circuito);
  }, [resultados2027, circuito, categoria]);

  const anteriores = historicos.filter((r) => r.anio === 2023 && r.circuito === circuito && r.categoria === categoria);
  const base = anio === 2023 ? anteriores : actuales;
  const anteriorPorClave = new Map(anteriores.map((r) => [r.espacio_clave, r]));
  const listaBancas = bancas.filter((b) => b.anio === anio && b.organismo === organismo);
  const totalBancas = listaBancas[0]?.total_bancas || (organismo === 'concejo_deliberante' ? 24 : 8);
  const existeDato = listaBancas.length > 0;

  return (
    <section className="ce-wrap">
      <div className="ce-heading">
        <span className="e27-kicker">OBSERVATORIO · LA MATANZA</span>
        <h2>Comparativa electoral <em>2023 / 2027</em></h2>
        <p>Resultados por circuito y total municipal, con variación en votos y porcentaje.</p>
      </div>
      <div className="ce-controls">
        <div className="ce-year-switch" role="group" aria-label="Año electoral">
          <button className={anio === 2023 ? 'active' : ''} onClick={() => setAnio(2023)}>2023</button>
          <button className={anio === 2027 ? 'active' : ''} onClick={() => setAnio(2027)}>2027</button>
        </div>
        <label>Circuito
          <select value={circuito} onChange={(e) => setCircuito(e.target.value)}>
            {circuitos.map((c) => <option key={c} value={c}>{c === 'TOTAL' ? 'Total La Matanza' : `Circuito ${c}`}</option>)}
          </select>
        </label>
        <label>Categoría
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            <option value="concejales">Concejales</option>
            <option value="consejeros_escolares">Consejeros escolares</option>
          </select>
        </label>
      </div>
      {error && <div className="ce-warning">{error}</div>}
      {cargando ? <div className="ce-empty">Consultando resultados comparativos…</div> : (
        <>
          <div className="ce-results-card">
            <div className="ce-results-title"><div><span className="e27-kicker">{circuito === 'TOTAL' ? 'RESULTADO MUNICIPAL' : `CIRCUITO ${circuito}`}</span><h3>Resultados {anio}</h3></div><span className="ce-source-tag">{anio === 2027 ? 'Escrutinio publicado' : 'Registro histórico'}</span></div>
            {base.length ? <div className="ce-results-list">
              {base.slice().sort((a,b) => b.votos - a.votos).map((r) => {
                const prev = anteriorPorClave.get(r.espacio_clave);
                const delta = anio === 2027 && prev ? r.porcentaje - prev.porcentaje : null;
                const deltaVotos = anio === 2027 && prev ? r.votos - prev.votos : null;
                return <article className="ce-result-row" key={r.espacio_clave}>
                  <i style={{ background: r.partido_color }} />
                  <div className="ce-result-main"><strong>{r.partido_nombre}</strong><small>{numero(r.votos)} votos</small></div>
                  <div className="ce-result-share"><strong>{Number(r.porcentaje).toFixed(2)}%</strong>
                    {delta !== null && <span className={delta >= 0 ? 'up' : 'down'}>{delta >= 0 ? '+' : ''}{delta.toFixed(2)} pp · {deltaVotos! >= 0 ? '+' : ''}{numero(deltaVotos!)} votos</span>}
                  </div>
                </article>;
              })}
            </div> : <div className="ce-empty">{anio === 2023 ? 'Todavía no hay resultados históricos de 2023 cargados para esta categoría y circuito.' : 'Todavía no hay resultados publicados para esta selección.'}</div>}
          </div>
          <div className="ce-results-card ce-seats-card">
            <div className="ce-results-title"><div><span className="e27-kicker">REPRESENTACIÓN POLÍTICA</span><h3>Distribución de bancas</h3></div></div>
            <div className="ce-controls ce-seats-controls">
              <div className="ce-year-switch"><button className={organismo === 'concejo_deliberante' ? 'active' : ''} onClick={() => setOrganismo('concejo_deliberante')}>Concejo Deliberante</button><button className={organismo === 'consejo_escolar' ? 'active' : ''} onClick={() => setOrganismo('consejo_escolar')}>Consejo Escolar</button></div>
            </div>
            <div className="ce-seat-years">
              {[2023, 2027].map((year) => {
                const rows = bancas.filter((b) => b.anio === year && b.organismo === organismo);
                const total = rows[0]?.total_bancas || totalBancas;
                return <div className="ce-seat-year" key={year}>
                  <div className="ce-seat-year-heading"><strong>{year}</strong><span>{rows.reduce((s,b) => s + b.bancas, 0)} / {total} bancas registradas</span></div>
                  {rows.length ? <Hemiciclo bancas={rows} total={total} animKey={year} /> : <div className="ce-empty ce-seat-empty">Distribución {year} pendiente de carga y verificación oficial.</div>}
                  <div className="ce-legend">{rows.map((b) => <span key={b.espacio_clave}><i style={{ background: b.partido_color }} />{b.partido_nombre}: <b>{b.bancas}</b></span>)}</div>
                </div>;
              })}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
