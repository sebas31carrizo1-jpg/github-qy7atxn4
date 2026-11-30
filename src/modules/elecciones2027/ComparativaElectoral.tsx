import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import './comparativaElectoral.css';

type Banca = {
  anio: number;
  tipo_eleccion: 'paso' | 'general' | 'balotaje';
  organismo: string;
  espacio_clave: string;
  partido_nombre: string;
  partido_color: string;
  bancas: number;
  total_bancas: number;
  fuente?: string | null;
  verificado: boolean;
};

type Props = { resultados2027?: unknown[] };

function numero(valor: number) {
  return new Intl.NumberFormat('es-AR').format(valor);
}

function Hemiciclo({ bancas, total }: { bancas: Banca[]; total: number }) {
  const dots = useMemo(() => {
    // Tres filas concéntricas, con separación constante y lectura clara en móvil.
    const filas = [
      { cantidad: 6, y: 52, inicio: 78, fin: 282 },
      { cantidad: 8, y: 84, inicio: 48, fin: 312 },
      { cantidad: 10, y: 116, inicio: 22, fin: 338 },
    ];
    const posiciones = filas.flatMap((fila) =>
      Array.from({ length: fila.cantidad }, (_, i) => ({
        x: fila.cantidad === 1 ? 180 : fila.inicio + (fila.fin - fila.inicio) * i / (fila.cantidad - 1),
        y: fila.y,
      })),
    );
    const colores = bancas.flatMap((b) => Array.from({ length: Math.max(0, b.bancas) }, () => b.partido_color));
    return posiciones.slice(0, total).map((p, i) => ({ ...p, color: colores[i] || '#cbd5e1', key: i }));
  }, [bancas, total]);

  return (
    <svg className="ce-hemicycle" viewBox="0 0 360 190" role="img" aria-label={`Distribución de ${total} bancas`}>
      <path d="M 12 137 Q 180 -8 348 137" fill="none" stroke="#e8edf3" strokeWidth="2" />
      {dots.map((dot) => <circle key={dot.key} cx={dot.x} cy={dot.y} r="9" fill={dot.color} stroke="#ffffff" strokeWidth="1.5" />)}
      <text x="180" y="160" textAnchor="middle" className="ce-seat-total">{bancas.reduce((s, b) => s + b.bancas, 0)}</text>
      <text x="180" y="176" textAnchor="middle" className="ce-seat-caption">BANCAS</text>
    </svg>
  );
}

export default function ComparativaElectoral(_props: Props) {
  const [bancas, setBancas] = useState<Banca[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let activo = true;
    (async () => {
      setCargando(true);
      const { data, error: consultaError } = await supabase
        .from('elecciones_bancas_comparativas')
        .select('anio,tipo_eleccion,organismo,espacio_clave,partido_nombre,partido_color,bancas,total_bancas,fuente,verificado')
        .in('anio', [2025, 2027])
        .eq('organismo', 'concejo_deliberante')
        .eq('verificado', true)
        .order('anio', { ascending: true });
      if (!activo) return;
      if (consultaError) setError('No se pudo consultar la composición legislativa verificada.');
      setBancas((data || []) as Banca[]);
      setCargando(false);
    })();
    return () => { activo = false; };
  }, []);

  const porAnio = (anio: number) => bancas.filter((b) => b.anio === anio);
  const totalValido = (filas: Banca[]) => filas.length > 0 && filas[0].total_bancas === 24
    && filas.reduce((s, b) => s + b.bancas, 0) === 24;

  return (
    <section className="ce-wrap">
      <div className="ce-heading">
        <span className="e27-kicker">OBSERVATORIO · LA MATANZA</span>
        <h2>Concejo Deliberante</h2>
        <p>Composición vigente registrada para 2025. La renovación de 2027 se completará con el escrutinio y la adjudicación oficial.</p>
      </div>
      {error && <div className="ce-warning">{error}</div>}
      {cargando ? <div className="ce-empty">Consultando composición legislativa…</div> : (
        <div className="ce-seat-years">
          {[2025, 2027].map((anio) => {
            const filas = porAnio(anio);
            const valido = totalValido(filas);
            return (
              <article className="ce-seat-year ce-results-card" key={anio}>
                <div className="ce-seat-year-heading">
                  <strong>{anio}</strong>
                  <span>{valido ? '24 / 24 bancas verificadas' : 'Composición pendiente de verificación'}</span>
                </div>
                {valido ? (
                  <>
                    <Hemiciclo bancas={filas} total={24} />
                    <div className="ce-legend">
                      {filas.map((b) => <span key={b.espacio_clave}><i style={{ background: b.partido_color }} />{b.partido_nombre}: <b>{numero(b.bancas)}</b></span>)}
                    </div>
                    <small className="ce-source-tag">{filas[0].fuente || 'Fuente oficial pendiente de consignar'}</small>
                  </>
                ) : (
                  <div className="ce-empty ce-seat-empty">
                    No se muestran bancas estimadas ni datos sin verificar. La distribución de {anio} aparecerá cuando esté respaldada por el escrutinio y la asignación oficial.
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      <p className="ce-footnote">La composición de 2025 refleja el reparto acumulado de las 24 bancas. En 2027 se actualizará con las 12 bancas que se renuevan, una vez verificada la adjudicación oficial.</p>
    </section>
  );
}
