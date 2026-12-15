import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { GeoJSON, MapContainer, useMap } from 'react-leaflet';
import type { FeatureCollection } from 'geojson';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './elecciones2027.css';
import { supabase } from '../../lib/supabase';

type Perfil = {
  user_id: string;
  email: string;
  nombre: string;
  rol: 'administrador_general' | 'responsable_escuela';
  activo: boolean;
};

type Colegio = {
  id: string;
  nombre: string;
  circuito: string | null;
  // Identificador estable del nombre original del KML; no se modifica al cambiar el nombre visible.
  nombre_normalizado?: string | null;
  identificador_kml?: string | null;
};

type ResultadoListaPublica = {
  lista_id: string;
  nombre: string;
  sigla: string;
  candidato: string;
  color: string;
  votos: number;
};

type ResultadoPartidoPublico = {
  partido_id: string;
  nombre: string;
  color: string;
  votos: number;
  candidato?: string;
  listas?: ResultadoListaPublica[];
};

type ParticipacionPublicaMesa = {
  mesa_id: string;
  votantes: number;
  hora: string;
};

type EscrutinioPublicoMesa = {
  mesa_id: string;
  votos_blancos: number;
  votos_nulos: number;
  partidos: ResultadoPartidoPublico[];
};

type Mesa = {
  id: string;
  numero: number;
  electores_habilitados: number;
  colegio_id: string;
};

type EscrutinioCargaGuardado = {
  id: string;
  user_id: string;
  estado: string;
  acta_url?: string | null;
  votos_partidos: Record<string, number>;
  votos_listas?: Record<string, number>;
  votos_blancos: number;
  votos_nulos: number;
};

type MesaConfiguracion = {
  numero: string;
};

type MesaAdminConfiguracion = {
  id: string | null;
  numero: string;
  reportes_total: number;
};

type UsuarioAdmin = {
  user_id: string;
  email: string;
  nombre: string;
  rol: 'responsable_escuela';
  activo: boolean;
  creado_en?: string | null;
  reportes_participacion: number;
  reportes_escrutinio: number;
  colegios: Array<{
    colegio_id: string;
    nombre: string;
    circuito: string | null;
    activo: boolean;
    mesas: Array<{ id: string; numero: number; reportes_total: number; reportes_participacion: number; reportes_escrutinio: number }>;
    numeros_mesas: number[];
    cantidad_mesas: number;
  }> ;
};

type Asignacion = {
  colegio_id: string;
  elecciones_colegios: Colegio | Colegio[] | null;
};

type ResultadoComparativo = { id:string; anio:number; circuito:string; categoria:'concejales'|'consejeros_escolares'; espacio_clave:string; partido_nombre:string; partido_color:string; votos:number; votos_informados?:boolean; porcentaje:number; fuente:string|null; verificado:boolean; tipo_eleccion:'paso'|'general'|'balotaje'|'provincial'|'nacional' };
type BancaComparativa = { id:string; anio:number; organismo:'concejo_deliberante'|'consejo_escolar'; espacio_clave:string; partido_nombre:string; partido_color:string; bancas:number; total_bancas:number; fuente:string|null; verificado:boolean; tipo_eleccion:'paso'|'general'|'balotaje' };
type Partido = { id: string; nombre: string; sigla: string; color: string; activo?: boolean; candidato_gobernador?: string; candidato_senador?: string; candidato_intendente?: string; candidato_concejal?: string };
type ListaElectoral = { id: string; partido_id: string; nombre: string; sigla: string; candidato_principal: string; candidato_gobernador?: string | null; candidato_senador?: string | null; candidato_intendente?: string | null; candidato_concejal?: string | null; color: string; activo: boolean; orden: number };

type ReportePendiente = {
  id: string;
  mesa_id: string;
  user_id: string;
  estado: string;
  creado_en: string;
  colegio?: string;
  mesa?: number;
  circuito?: string;
  responsable?: string;
  electores_habilitados?: number;
  franjas?: Array<{ hora: string; votantes: number }>;
  votosPartidos?: Array<{ nombre: string; sigla?: string; color?: string; votos: number }>;
  votos_blancos?: number;
  votos_nulos?: number;
  totalVotos?: number;
  acta_url?: string | null;
  acta_signed_url?: string | null;
  tipo: 'participacion' | 'escrutinio';
};

type DatoCircuito = {
  circuito: string;
  porcentaje: number;
  votantes?: number;
  habilitados?: number;
  partido?: string;
  color?: string;
  votos?: number;
  partidos?: Array<{ clave: string; nombre: string; color: string; votos: number; porcentaje: number }>;
};

type ResultadoGanadorColegio = {
  partido_id: string;
  partido: string;
  color: string;
  votos: number;
  porcentaje: number;
  total_escrutado: number;
};

const municipioUrl = `${import.meta.env.BASE_URL}la-matanza-municipio.geojson`;

// Catálogo inicial de los 25 circuitos electorales de La Matanza.
// En la siguiente etapa se vinculará con los circuitos registrados en Supabase.
const CIRCUITOS_ELECTORALES = [
  '0626', '0626A', '0627', '0628', '0629',
  '0629A', '0629B', '0630', '0631', '0631A',
  '0631B', '0631C', '0631D', '0632', '0632A',
  '0632B', '0633', '0634', '0635', '0635A',
  '0635B', '0635C', '0635D', '0635E', '0635F',
] as const;

// Cortes horarios para registrar la participación acumulada durante la jornada.
const HORARIOS_PARTICIPACION = Array.from({ length: 21 }, (_, index) => {
  const totalMinutos = 8 * 60 + index * 30;
  const hora = Math.floor(totalMinutos / 60);
  const minutos = totalMinutos % 60;
  return `${String(hora).padStart(2, '0')}:${String(minutos).padStart(2, '0')}`;
});

function AjustarMapa({ data, circuito = '' }: { data: FeatureCollection | null; circuito?: string }) {
  const map = useMap();
  useEffect(() => {
    if (!data?.features?.length) return;
    const features = circuito
      ? data.features.filter((feature) => {
          const props = feature.properties as Record<string, unknown> | null;
          return normalizarCodigoCircuito(String(props?.circuito ?? props?.CIRCUITO ?? '')) === normalizarCodigoCircuito(circuito);
        })
      : data.features;
    if (!features.length) return;
    const bounds = L.geoJSON({ type: 'FeatureCollection', features } as never).getBounds();
    if (!bounds.isValid()) return;
    if (circuito) map.fitBounds(bounds, { padding: [38, 38], maxZoom: 12, animate: true });
    else map.fitBounds(bounds, { padding: [25, 25] });
  }, [data, circuito, map]);
  return null;
}


function convertirKml(kml: string): FeatureCollection {
  const xml = new DOMParser().parseFromString(kml, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('El archivo KML no tiene un formato válido.');

  const normalizarCarpeta = (valor: string) => valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  // El KML contiene una carpeta independiente llamada "circuitos".
  // Se excluye esa capa: en esta vista solo deben quedar polígonos de establecimientos.
  const placemarks: Element[] = [];
  const recorrerCapas = (node: Element) => {
    for (const child of Array.from(node.children)) {
      const tipo = child.localName;
      if (tipo === 'Folder') {
        const nombreCarpeta = Array.from(child.getElementsByTagNameNS('*', 'name'))[0]?.textContent?.trim() || '';
        if (normalizarCarpeta(nombreCarpeta) === 'circuitos') continue;
        recorrerCapas(child);
      } else if (tipo === 'Placemark') {
        placemarks.push(child);
      } else {
        // El KML suele envolver las carpetas dentro de Document/Folder raíz.
        recorrerCapas(child);
      }
    }
  };
  recorrerCapas(xml.documentElement);

  const features: any[] = [];
  const leerTexto = (node: Element, tag: string) =>
    Array.from(node.getElementsByTagNameNS('*', tag))[0]?.textContent?.trim() || '';

  for (const placemark of placemarks) {
    const nombre = leerTexto(placemark, 'name');
    // Los puntos y recorridos del KML no son polígonos de colegios.
    if (!nombre || !placemark.getElementsByTagNameNS('*', 'Polygon').length) continue;

    const polygons = Array.from(placemark.getElementsByTagNameNS('*', 'Polygon'));
    const coordinates = polygons.map((polygon) => {
      const rings = Array.from(polygon.getElementsByTagNameNS('*', 'coordinates'));
      return rings.map((ring) => (ring.textContent || '').trim().split(/\s+/)
        .map((pair) => pair.split(',').slice(0, 2).map(Number))
        .filter((pair) => pair.length === 2 && pair.every(Number.isFinite)));
    }).filter((poly) => poly[0]?.length >= 4);

    if (!coordinates.length) continue;
    features.push({
      type: 'Feature',
      geometry: coordinates.length === 1
        ? { type: 'Polygon', coordinates: coordinates[0] }
        : { type: 'MultiPolygon', coordinates },
      properties: { nombre, tipo: 'establecimiento' },
    });
  }

  return { type: 'FeatureCollection', features };
}

function normalizarNombreColegio(valor: string) {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\bn[º°]\s*/g, '')
    .replace(/\bn(?=\d)/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function CentrarPoligonoColegio({
  data,
  colegioSeleccionado,
}: {
  data: FeatureCollection;
  colegioSeleccionado?: string;
}) {
  const map = useMap();

  useEffect(() => {
    const objetivo = normalizarNombreColegio(colegioSeleccionado || '');
    if (!objetivo) return;
    const feature = data.features.find((item) => {
      const nombre = String((item.properties as any)?.nombre || '');
      return normalizarNombreColegio(nombre) === objetivo;
    });
    if (!feature) return;
    const bounds = L.geoJSON(feature as never).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [42, 42], maxZoom: 14, animate: true });
    }
  }, [data, colegioSeleccionado, map]);

  return null;
}

function colorGanadorPorIntensidad(color: string, porcentaje: number) {
  const hex = /^#([0-9a-f]{6})$/i.test(color) ? color.slice(1) : '168eae';
  const rgb = [0, 2, 4].map((pos) => parseInt(hex.slice(pos, pos + 2), 16));
  const intensidad = Math.max(0, Math.min(100, porcentaje)) / 100;
  // El tono crece con el porcentaje: una victoria ajustada queda clara y una
  // victoria amplia se acerca al color pleno del partido.
  const proporcionColor = 0.18 + intensidad * 0.82;
  const resultado = rgb.map((canal) => Math.round(255 - (255 - canal) * proporcionColor));
  return `#${resultado.map((canal) => canal.toString(16).padStart(2, '0')).join('')}`;
}

function MapaColegios({
  data,
  municipio,
  colegioSeleccionado,
  resultados,
  onSeleccionar,
}: {
  data: FeatureCollection | null;
  municipio: FeatureCollection | null;
  colegioSeleccionado?: string;
  resultados: Record<string, ResultadoGanadorColegio>;
  onSeleccionar: (nombre: string) => void;
}) {
  if (!data) return <div className="e27-map-loading">Cargando los polígonos de colegios…</div>;
  const seleccionado = normalizarNombreColegio(colegioSeleccionado || '');
  const firmaResultados = Object.entries(resultados)
    .map(([key, resultado]) => `${key}:${resultado.partido_id}:${resultado.porcentaje.toFixed(2)}`)
    .join('|');

  const anillosMunicipales = (municipio?.features ?? []).flatMap((feature) => {
    const geometry = feature.geometry;
    if (geometry.type === 'Polygon') return [geometry.coordinates[0]];
    if (geometry.type === 'MultiPolygon') return geometry.coordinates.map((polygon) => polygon[0]);
    return [];
  });
  const mascaraExterior: FeatureCollection | null = anillosMunicipales.length ? {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { tipo: 'mascara-exterior-municipal' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [[-180, -90], [180, -90], [180, 90], [-180, 90], [-180, -90]],
          ...anillosMunicipales,
        ],
      },
    }],
  } : null;

  return (
    <MapContainer center={[-34.75, -58.62]} zoom={10} scrollWheelZoom className="e27-map e27-map-college-only">
      <AjustarMapa data={data} />
      <CentrarPoligonoColegio data={data} colegioSeleccionado={colegioSeleccionado} />
      <GeoJSON
        key={firmaResultados}
        data={data as never}
        style={(feature) => {
          const name = String((feature?.properties as any)?.nombre || '');
          const llave = normalizarNombreColegio(name);
          const isSelected = Boolean(seleccionado) && llave === seleccionado;
          const resultado = resultados[llave];
          const fillColor = resultado
            ? colorGanadorPorIntensidad(resultado.color, resultado.porcentaje)
            : '#f7fafc';
          return {
            color: isSelected ? '#087f9f' : resultado ? resultado.color : '#a8b7c2',
            weight: isSelected ? 2.4 : resultado ? 1.05 : 0.7,
            fillColor: isSelected && resultado ? colorGanadorPorIntensidad(resultado.color, Math.max(resultado.porcentaje, 55)) : isSelected ? '#b8e9f4' : fillColor,
            fillOpacity: resultado ? 0.86 : isSelected ? 0.62 : 0.34,
            opacity: 1,
            interactive: true,
            className: isSelected
              ? 'e27-college-polygon e27-college-polygon-selected'
              : resultado
                ? 'e27-college-polygon e27-college-polygon-with-results'
                : 'e27-college-polygon',
          };
        }}
        onEachFeature={(feature, layer) => {
          const name = String((feature.properties as any)?.nombre || 'Colegio');
          const resultado = resultados[normalizarNombreColegio(name)];
          const detalle = resultado
            ? `<strong>${resultado.partido}</strong><br/>${resultado.porcentaje.toFixed(1)}% · ${numeroAR(resultado.votos)} votos`
            : 'Sin escrutinio publicado';
          layer.bindTooltip(`<strong>${name}</strong><br/>${detalle}<br/><small>Hacé clic para consultar el establecimiento</small>`, {
            sticky: true,
            className: 'e27-college-tooltip',
          });
          layer.on('click', () => onSeleccionar(name));
        }}
      />
      {mascaraExterior && <GeoJSON
        data={mascaraExterior as never}
        style={() => ({
          stroke: false,
          color: '#edf7fa',
          weight: 0,
          opacity: 0,
          fillColor: '#edf7fa',
          fillOpacity: 1,
          interactive: false,
          fillRule: 'evenodd',
        })}
      />}
      {municipio && <GeoJSON
        data={municipio as never}
        style={() => ({
          color: '#174b67',
          weight: 2.2,
          opacity: 0.95,
          fillColor: '#e8f5fa',
          fillOpacity: 0.12,
          interactive: false,
        })}
      />}
    </MapContainer>
  );
}

function MapaMunicipal({ data, color }: { data: FeatureCollection | null; color: string }) {
  if (!data) return <div className="e27-map-loading">Cargando mapa municipal…</div>;
  return (
    <MapContainer center={[-34.75, -58.62]} zoom={10} scrollWheelZoom className="e27-map e27-map-municipio">
      <AjustarMapa data={data} />
      <GeoJSON
        key={color}
        data={data as never}
        style={() => ({
          color: '#17324d',
          weight: 2,
          opacity: 1,
          fillColor: color,
          fillOpacity: 0.82,
        })}
      />
    </MapContainer>
  );
}

const LOCALIDADES_POR_CIRCUITO: Record<string, string> = {
  '626': 'San Justo / Villa Luzuriaga',
  '626A': 'San Justo / Isidro Casanova',
  '627': 'Lomas del Mirador / San Justo',
  '628': 'Ramos Mejía / Lomas del Mirador',
  '629': 'Villa Luzuriaga',
  '629A': 'Rafael Castillo / Isidro Casanova',
  '629B': 'Isidro Casanova',
  '630': 'Ramos Mejía',
  '631': 'La Tablada / Lomas del Mirador',
  '631A': 'Ciudad Evita',
  '631B': 'Ciudad Evita',
  '631C': 'Isidro Casanova',
  '631D': 'San Justo',
  '632': 'Aldo Bonzi',
  '632A': 'La Tablada',
  '632B': 'San Justo',
  '633': 'Tapiales / Villa Madero / Ciudad Celina',
  '634': 'La Tablada / Lomas del Mirador',
  '635': 'Rafael Castillo / Gregorio de Laferrere',
  '635A': 'González Catán',
  '635B': 'Gregorio de Laferrere',
  '635C': 'González Catán',
  '635D': 'Virrey del Pino',
  '635E': 'Virrey del Pino',
  '635F': '20 de Junio',
};

const normalizarCodigoCircuito = (codigo: string) => String(codigo || '').trim().replace(/^0+/, '');

const etiquetaCircuito = (codigo: string) => {
  const codigoNormalizado = normalizarCodigoCircuito(codigo);
  return `Circuito ${codigoNormalizado} (${LOCALIDADES_POR_CIRCUITO[codigoNormalizado] || 'localidad no especificada'})`;
};

function MapaCircuitos({
  data,
  valores,
  modo,
  selectedCircuit = '',
  onSeleccionarCircuito,
}: {
  data: FeatureCollection | null;
  valores: Record<string, DatoCircuito>;
  modo: 'participacion' | 'resultados';
  selectedCircuit?: string;
  onSeleccionarCircuito?: (codigo: string) => void;
}) {
  if (!data) return <div className="e27-map-loading">Cargando circuitos electorales…</div>;

  const colorVerde = (porcentaje: number) => {
    if (porcentaje <= 0) return '#e5e7eb';
    const t = Math.max(0, Math.min(1, porcentaje / 100));
    const start = [220, 252, 231];
    const end = [20, 83, 45];
    return `rgb(${start.map((v, i) => Math.round(v + (end[i] - v) * t)).join(',')})`;
  };
  const mezclarConBlanco = (hex: string, porcentaje: number) => {
    const limpio = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : '1594D2';
    const rgb = [0, 2, 4].map((i) => parseInt(limpio.slice(i, i + 2), 16));
    const intensidad = Math.max(0.22, Math.min(1, porcentaje / 65));
    return `rgb(${rgb.map((v) => Math.round(255 - (255 - v) * intensidad)).join(',')})`;
  };

  return (
    <MapContainer center={[-34.75, -58.62]} zoom={10} scrollWheelZoom className="e27-map">
      <AjustarMapa data={data} circuito={selectedCircuit} />
      <GeoJSON
        key={`${modo}-${Object.entries(valores).map(([codigo, dato]) => `${codigo}:${dato.partido || ""}:${dato.porcentaje}:${dato.votos || 0}`).join("|")}-${selectedCircuit}`}
        data={data as never}
        style={(feature) => {
          const props = feature?.properties as Record<string, unknown> | undefined;
          const codigoOriginal = String(props?.circuito ?? props?.CIRCUITO ?? '').trim();
          const codigo = normalizarCodigoCircuito(codigoOriginal);
          const dato = valores[codigo] || valores[codigoOriginal];
          const seleccionado = Boolean(selectedCircuit) && codigo === selectedCircuit;
          const fill = modo === 'participacion'
            ? colorVerde(dato?.porcentaje ?? 0)
            : (dato?.color ? mezclarConBlanco(dato.color, dato.porcentaje) : '#e7edf2');
          const intensidad = modo === 'participacion'
            ? 0.85
            : dato ? 0.92 : 0.55;
          return {
            color: seleccionado ? '#e89a21' : '#526b7e',
            weight: seleccionado ? 4.5 : 1.5,
            opacity: selectedCircuit && !seleccionado ? 0.55 : 1,
            fillColor: fill,
            fillOpacity: seleccionado ? Math.max(intensidad, 0.78) : selectedCircuit ? intensidad * 0.48 : intensidad,
          };
        }}
        onEachFeature={(feature, layer) => {
          const props = feature.properties as Record<string, unknown> | undefined;
          const codigoOriginal = String(props?.circuito ?? props?.CIRCUITO ?? '').trim() || 'Circuito';
          const codigo = normalizarCodigoCircuito(codigoOriginal);
          const dato = valores[codigo] || valores[codigoOriginal];
          const detalle = modo === 'participacion'
            ? dato
              ? `${dato.porcentaje.toFixed(1)}% de participación · ${numeroAR(dato.votantes || 0)} votantes`
              : 'Sin reporte publicado'
            : dato
              ? `${dato.partido} · ${dato.porcentaje.toFixed(1)}% · ${numeroAR(dato.votos || 0)} votos`
              : 'Sin escrutinio publicado';
          layer.bindTooltip(`<strong>${etiquetaCircuito(codigo)}</strong><br/>${detalle}<br/><small>Tocá para ver el detalle del circuito</small>`, {
            sticky: true,
            className: 'e27-map-tooltip',
          });
          if (codigo !== 'Circuito') {
            layer.on('click', () => onSeleccionarCircuito?.(codigo));
          }
        }}
      />
    </MapContainer>
  );
}



const RESULTADOS_HISTORICOS_DISTRITO: ResultadoComparativo[] = [
  // Junta Electoral PBA · Escrutinio definitivo · Distrito 061 · Total La Matanza.
  // Se conservan las denominaciones originales de las listas de cada elección.
  {id:'2015-fpv',anio:2015,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fpv',partido_nombre:'Alianza Frente para la Victoria',partido_color:'#1594D2',votos:352422,porcentaje:47.74,fuente:'Junta Electoral PBA · Escrutinio definitivo 2015 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2015-cambiemos',anio:2015,circuito:'TOTAL',categoria:'concejales',espacio_clave:'cambiemos',partido_nombre:'Alianza Cambiemos Buenos Aires',partido_color:'#E2B52B',votos:189487,porcentaje:25.67,fuente:'Junta Electoral PBA · Escrutinio definitivo 2015 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2015-una',anio:2015,circuito:'TOTAL',categoria:'concejales',espacio_clave:'una',partido_nombre:'Alianza Unidos por una Nueva Alternativa',partido_color:'#8C6BB1',votos:143234,porcentaje:19.40,fuente:'Junta Electoral PBA · Escrutinio definitivo 2015 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2015-fit',anio:2015,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Aza. Fte. de Izquierda y los Trabajadores',partido_color:'#D34A4A',votos:34209,porcentaje:4.63,fuente:'Junta Electoral PBA · Escrutinio definitivo 2015 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2015-progresistas',anio:2015,circuito:'TOTAL',categoria:'concejales',espacio_clave:'progresistas',partido_nombre:'Alianza Progresistas',partido_color:'#159C8C',votos:18896,porcentaje:2.56,fuente:'Junta Electoral PBA · Escrutinio definitivo 2015 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2017-uc',anio:2017,circuito:'TOTAL',categoria:'concejales',espacio_clave:'unidad-ciudadana',partido_nombre:'Alianza Unidad Ciudadana',partido_color:'#1594D2',votos:397298,porcentaje:50.02,fuente:'Junta Electoral PBA · Escrutinio definitivo 2017 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2017-cambiemos',anio:2017,circuito:'TOTAL',categoria:'concejales',espacio_clave:'cambiemos',partido_nombre:'Alianza Cambiemos Buenos Aires',partido_color:'#E2B52B',votos:239438,porcentaje:30.14,fuente:'Junta Electoral PBA · Escrutinio definitivo 2017 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2017-1pais',anio:2017,circuito:'TOTAL',categoria:'concejales',espacio_clave:'una',partido_nombre:'Alianza 1 País',partido_color:'#8C6BB1',votos:73831,porcentaje:9.29,fuente:'Junta Electoral PBA · Escrutinio definitivo 2017 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2017-fit',anio:2017,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Alianza Frente de Izquierda y de los Trabajadores',partido_color:'#D34A4A',votos:44064,porcentaje:5.55,fuente:'Junta Electoral PBA · Escrutinio definitivo 2017 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2017-fj',anio:2017,circuito:'TOTAL',categoria:'concejales',espacio_clave:'frente-justicialista',partido_nombre:'Alianza Frente Justicialista',partido_color:'#6689A6',votos:39702,porcentaje:5.00,fuente:'Junta Electoral PBA · Escrutinio definitivo 2017 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2019-fdt',anio:2019,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Frente de Todos',partido_color:'#1594D2',votos:531031,porcentaje:64.18,fuente:'Junta Electoral PBA · Escrutinio definitivo 2019 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2019-jxc',anio:2019,circuito:'TOTAL',categoria:'concejales',espacio_clave:'juntos-por-el-cambio',partido_nombre:'Juntos por el Cambio',partido_color:'#E2B52B',votos:206745,porcentaje:24.99,fuente:'Junta Electoral PBA · Escrutinio definitivo 2019 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2019-cf',anio:2019,circuito:'TOTAL',categoria:'concejales',espacio_clave:'consenso-federal',partido_nombre:'Consenso Federal',partido_color:'#8C6BB1',votos:44365,porcentaje:5.36,fuente:'Junta Electoral PBA · Escrutinio definitivo 2019 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2019-fit',anio:2019,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda y de Trabajadores-Unidad',partido_color:'#D34A4A',votos:30734,porcentaje:3.71,fuente:'Junta Electoral PBA · Escrutinio definitivo 2019 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2019-nos',anio:2019,circuito:'TOTAL',categoria:'concejales',espacio_clave:'frente-nos',partido_nombre:'Frente NOS',partido_color:'#159C8C',votos:14493,porcentaje:1.75,fuente:'Junta Electoral PBA · Escrutinio definitivo 2019 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2021-fdt',anio:2021,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Frente de Todos',partido_color:'#1594D2',votos:343707,porcentaje:46.63,fuente:'Junta Electoral PBA · Escrutinio definitivo 2021 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2021-juntos',anio:2021,circuito:'TOTAL',categoria:'concejales',espacio_clave:'juntos-por-el-cambio',partido_nombre:'Alianza Juntos',partido_color:'#E2B52B',votos:208822,porcentaje:28.33,fuente:'Junta Electoral PBA · Escrutinio definitivo 2021 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2021-fit',anio:2021,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda y de Trabajadores',partido_color:'#D34A4A',votos:71331,porcentaje:9.68,fuente:'Junta Electoral PBA · Escrutinio definitivo 2021 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2021-al',anio:2021,circuito:'TOTAL',categoria:'concejales',espacio_clave:'avanza-libertad',partido_nombre:'Alianza Avanza Libertad',partido_color:'#6B4EFF',votos:52773,porcentaje:7.16,fuente:'Junta Electoral PBA · Escrutinio definitivo 2021 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2021-vamos',anio:2021,circuito:'TOTAL',categoria:'concejales',espacio_clave:'vamos-con-vos',partido_nombre:'Frente Vamos con Vos',partido_color:'#8C6BB1',votos:34394,porcentaje:4.67,fuente:'Junta Electoral PBA · Escrutinio definitivo 2021 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2021-ucb',anio:2021,circuito:'TOTAL',categoria:'concejales',espacio_clave:'union-celeste-blanco',partido_nombre:'Partido Unión Celeste y Blanco',partido_color:'#159C8C',votos:25993,porcentaje:3.53,fuente:'Junta Electoral PBA · Escrutinio definitivo 2021 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2023-up',anio:2023,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Unión por la Patria',partido_color:'#1594D2',votos:418256,porcentaje:53.73,fuente:'Junta Electoral PBA · Escrutinio definitivo 2023 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2023-lla',anio:2023,circuito:'TOTAL',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:174430,porcentaje:22.41,fuente:'Junta Electoral PBA · Escrutinio definitivo 2023 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2023-jxc',anio:2023,circuito:'TOTAL',categoria:'concejales',espacio_clave:'juntos-por-el-cambio',partido_nombre:'Juntos por el Cambio',partido_color:'#E2B52B',votos:143504,porcentaje:18.44,fuente:'Junta Electoral PBA · Escrutinio definitivo 2023 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2023-fit',anio:2023,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda y Trabajadores Unidad',partido_color:'#D34A4A',votos:42231,porcentaje:5.43,fuente:'Junta Electoral PBA · Escrutinio definitivo 2023 · Distrito 061',verificado:true,tipo_eleccion:'general'},

  // Votos en blanco y nulos del escrutinio definitivo: se muestran como categorías separadas.
  {id:'2015-blancos',anio:2015,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__blancos',partido_nombre:'Votos en blanco',partido_color:'#64748b',votos:77908,porcentaje:9.50,fuente:'Junta Electoral PBA · Escrutinio definitivo 2015 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2015-nulos',anio:2015,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__nulos',partido_nombre:'Votos nulos',partido_color:'#8b5cf6',votos:3916,porcentaje:0.48,fuente:'Junta Electoral PBA · Escrutinio definitivo 2015 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2017-blancos',anio:2017,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__blancos',partido_nombre:'Votos en blanco',partido_color:'#64748b',votos:23155,porcentaje:2.82,fuente:'Junta Electoral PBA · Escrutinio definitivo 2017 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2017-nulos',anio:2017,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__nulos',partido_nombre:'Votos nulos',partido_color:'#8b5cf6',votos:4238,porcentaje:0.52,fuente:'Junta Electoral PBA · Escrutinio definitivo 2017 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2019-blancos',anio:2019,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__blancos',partido_nombre:'Votos en blanco',partido_color:'#64748b',votos:37737,porcentaje:4.34,fuente:'Junta Electoral PBA · Escrutinio definitivo 2019 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2019-nulos',anio:2019,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__nulos',partido_nombre:'Votos nulos',partido_color:'#8b5cf6',votos:5320,porcentaje:0.61,fuente:'Junta Electoral PBA · Escrutinio definitivo 2019 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2021-blancos',anio:2021,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__blancos',partido_nombre:'Votos en blanco',partido_color:'#64748b',votos:32942,porcentaje:4.24,fuente:'Junta Electoral PBA · Escrutinio definitivo 2021 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2021-nulos',anio:2021,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__nulos',partido_nombre:'Votos nulos',partido_color:'#8b5cf6',votos:7322,porcentaje:0.94,fuente:'Junta Electoral PBA · Escrutinio definitivo 2021 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2023-blancos',anio:2023,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__blancos',partido_nombre:'Votos en blanco',partido_color:'#64748b',votos:88085,porcentaje:10.11,fuente:'Junta Electoral PBA · Escrutinio definitivo 2023 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2023-nulos',anio:2023,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__nulos',partido_nombre:'Votos nulos',partido_color:'#8b5cf6',votos:4542,porcentaje:0.52,fuente:'Junta Electoral PBA · Escrutinio definitivo 2023 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  // 2025 · Elecciones provinciales 7 de septiembre · Distrito 061.
  {id:'2025p-fp',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Alianza Fuerza Patria',partido_color:'#1594D2',votos:359389,porcentaje:52.86,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-lla',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'Alianza La Libertad Avanza',partido_color:'#6B4EFF',votos:196559,porcentaje:28.91,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-fit',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda y de Trabajadores - Unidad',partido_color:'#D34A4A',votos:52815,porcentaje:7.77,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-nuevos-aires',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'nuevos-aires',partido_nombre:'Alianza Nuevos Aires',partido_color:'#E2B52B',votos:21671,porcentaje:3.19,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-somos-ba',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'somos-buenos-aires',partido_nombre:'Alianza Somos Buenos Aires',partido_color:'#159C8C',votos:10022,porcentaje:1.47,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-union-libertad',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'union-y-libertad',partido_nombre:'Alianza Unión y Libertad',partido_color:'#8C6BB1',votos:7756,porcentaje:1.14,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-potencia',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'potencia',partido_nombre:'Alianza Potencia',partido_color:'#6689A6',votos:6321,porcentaje:0.93,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-po',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'partido-obrero',partido_nombre:'Partido Política Obrera',partido_color:'#B45309',votos:5543,porcentaje:0.82,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-union-liberal',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'union-liberal',partido_nombre:'Alianza Unión Liberal',partido_color:'#0F766E',votos:4098,porcentaje:0.60,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-mas',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'mas',partido_nombre:'Movimiento Avanzada Socialista',partido_color:'#BE185D',votos:3986,porcentaje:0.59,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-pff',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'frente-patriota-federal',partido_nombre:'Partido Frente Patriota Federal',partido_color:'#7C3AED',votos:3227,porcentaje:0.47,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-libertario',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'partido-libertario',partido_nombre:'Partido Libertario',partido_color:'#4338CA',votos:2254,porcentaje:0.33,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-construyendo',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'construyendo-porvenir',partido_nombre:'Construyendo Porvenir',partido_color:'#A16207',votos:2205,porcentaje:0.32,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-valores',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'valores-republicanos',partido_nombre:'Valores Republicanos',partido_color:'#475569',votos:1873,porcentaje:0.28,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-tiempo',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'tiempo-de-todos',partido_nombre:'Partido Tiempo de Todos',partido_color:'#0E7490',votos:1829,porcentaje:0.27,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-es-con-vos',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'es-con-vos',partido_nombre:'Alianza Es con Vos es con Nosotros',partido_color:'#64748B',votos:326,porcentaje:0.05,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-blancos',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__blancos',partido_nombre:'Votos en blanco',partido_color:'#64748b',votos:21767,porcentaje:3.10,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'provincial'},
  {id:'2025p-nulos',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__nulos',partido_nombre:'Votos nulos',partido_color:'#8b5cf6',votos:0,votos_informados:false,porcentaje:0,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061 · No figura cantidad de votos nulos; total de votos = positivos + blancos',verificado:true,tipo_eleccion:'provincial'},
  // Octubre 2025: elección nacional, separada de la elección provincial de concejales del 7/9/2025.
  {id:'2025n-fp',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Alianza Fuerza Patria',partido_color:'#1594D2',votos:335217,porcentaje:48.45,fuente:'Ministerio del Interior · Elecciones nacionales octubre 2025 · La Matanza · Provisorio',verificado:false,tipo_eleccion:'nacional'},
  {id:'2025n-lla',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'Alianza La Libertad Avanza',partido_color:'#6B4EFF',votos:225035,porcentaje:32.52,fuente:'Ministerio del Interior · Elecciones nacionales octubre 2025 · La Matanza · Provisorio',verificado:false,tipo_eleccion:'nacional'},
  {id:'2025n-fit',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda y de Trabajadores - Unidad',partido_color:'#D34A4A',votos:48896,porcentaje:7.07,fuente:'Ministerio del Interior · Elecciones nacionales octubre 2025 · La Matanza · Provisorio',verificado:false,tipo_eleccion:'nacional'},
  {id:'2025n-pfc',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'propuesta-federal-cambio',partido_nombre:'Propuesta Federal para el Cambio',partido_color:'#E2B52B',votos:21996,porcentaje:3.18,fuente:'Ministerio del Interior · Elecciones nacionales octubre 2025 · La Matanza · Provisorio',verificado:false,tipo_eleccion:'nacional'},
  {id:'2025n-pu',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'provincias-unidas',partido_nombre:'Alianza Provincias Unidas',partido_color:'#159C8C',votos:14141,porcentaje:2.04,fuente:'Ministerio del Interior · Elecciones nacionales octubre 2025 · La Matanza · Provisorio',verificado:false,tipo_eleccion:'nacional'},
  {id:'2025n-pnba',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'nuevo-buenos-aires',partido_nombre:'Partido Nuevo Buenos Aires',partido_color:'#8C6BB1',votos:11063,porcentaje:1.60,fuente:'Ministerio del Interior · Elecciones nacionales octubre 2025 · La Matanza · Provisorio',verificado:false,tipo_eleccion:'nacional'},
  {id:'2025n-pff',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'frente-patriota-federal',partido_nombre:'Frente Patriota Federal',partido_color:'#6689A6',votos:11008,porcentaje:1.59,fuente:'Ministerio del Interior · Elecciones nacionales octubre 2025 · La Matanza · Provisorio',verificado:false,tipo_eleccion:'nacional'},
  {id:'2025n-blancos',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__blancos',partido_nombre:'Votos en blanco',partido_color:'#64748b',votos:0,votos_informados:false,porcentaje:1.02,fuente:'Ministerio del Interior · Elecciones nacionales octubre 2025 · La Matanza · Porcentaje informado por el usuario',verificado:false,tipo_eleccion:'nacional'},
  {id:'2025n-nulos',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'__nulos',partido_nombre:'Votos nulos',partido_color:'#8b5cf6',votos:0,votos_informados:false,porcentaje:1.80,fuente:'Ministerio del Interior · Elecciones nacionales octubre 2025 · La Matanza · Porcentaje informado por el usuario',verificado:false,tipo_eleccion:'nacional'}
];

const RESULTADOS_2025_CONCEJALES: ResultadoComparativo[] = [
  {id:'2025-fp',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:359389,porcentaje:52.86,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-lla',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:196559,porcentaje:28.91,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-fit',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda y de Trabajadores-Unidad',partido_color:'#D34A4A',votos:52815,porcentaje:7.77,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-na',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'nuevos-aires',partido_nombre:'Nuevos Aires',partido_color:'#159C8C',votos:21671,porcentaje:3.19,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-sba',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'somos-buenos-aires',partido_nombre:'Somos Buenos Aires',partido_color:'#C28A42',votos:10022,porcentaje:1.47,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-uy',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'union-y-libertad',partido_nombre:'Unión y Libertad',partido_color:'#7A8794',votos:7756,porcentaje:1.14,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-pot',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'potencia',partido_nombre:'Potencia',partido_color:'#8C6BB1',votos:6321,porcentaje:0.93,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-po',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'politica-obrera',partido_nombre:'Política Obrera',partido_color:'#B84A4A',votos:5543,porcentaje:0.82,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-ul',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'union-liberal',partido_nombre:'Unión Liberal',partido_color:'#6C8A9E',votos:4098,porcentaje:0.6,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-mas',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'mas',partido_nombre:'Movimiento Avanzada Socialista',partido_color:'#B45C8C',votos:3986,porcentaje:0.59,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-pff',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'patriota-federal',partido_nombre:'Frente Patriota Federal',partido_color:'#8D6572',votos:3227,porcentaje:0.47,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-lib',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'partido-libertario',partido_nombre:'Partido Libertario',partido_color:'#4C8BBD',votos:2254,porcentaje:0.33,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-cp',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'construyendo-porvenir',partido_nombre:'Construyendo Porvenir',partido_color:'#7C9B70',votos:2205,porcentaje:0.32,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-vr',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'valores-republicanos',partido_nombre:'Valores Republicanos',partido_color:'#9A8B52',votos:1873,porcentaje:0.28,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-tdt',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'tiempo-de-todos',partido_nombre:'Tiempo de Todos',partido_color:'#6E8D84',votos:1829,porcentaje:0.27,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'},
  {id:'2025-ecv',anio:2025,circuito:'TOTAL',categoria:'concejales',espacio_clave:'es-con-vos',partido_nombre:'Es con Vos, Es con Nosotros',partido_color:'#8C8C8C',votos:326,porcentaje:0.05,fuente:'Junta Electoral PBA · Escrutinio definitivo 2025 · Distrito 061',verificado:true,tipo_eleccion:'general'}
];

const RESULTADOS_2025_CIRCUITOS: ResultadoComparativo[] = [
  {id:'2025-626-fp',anio:2025,circuito:'0626',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:12672,porcentaje:37.57,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-626-lla',anio:2025,circuito:'0626',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:13561,porcentaje:40.20,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-626-fit',anio:2025,circuito:'0626',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:3184,porcentaje:9.44,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-626A-fp',anio:2025,circuito:'0626A',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:10805,porcentaje:43.76,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-626A-lla',anio:2025,circuito:'0626A',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:8535,porcentaje:34.54,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-626A-fit',anio:2025,circuito:'0626A',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:2461,porcentaje:9.96,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-627-fp',anio:2025,circuito:'0627',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:4679,porcentaje:40.27,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-627-lla',anio:2025,circuito:'0627',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:4481,porcentaje:38.57,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-627-fit',anio:2025,circuito:'0627',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:965,porcentaje:8.30,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-628-fp',anio:2025,circuito:'0628',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:9541,porcentaje:28.22,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-628-lla',anio:2025,circuito:'0628',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:16584,porcentaje:49.06,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-628-fit',anio:2025,circuito:'0628',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:3050,porcentaje:9.02,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-629-fp',anio:2025,circuito:'0629',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:11432,porcentaje:55.04,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-629-lla',anio:2025,circuito:'0629',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:5413,porcentaje:26.06,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-629-fit',anio:2025,circuito:'0629',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:1641,porcentaje:7.90,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-629A-fp',anio:2025,circuito:'0629A',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:196787,porcentaje:56.45,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-629A-lla',anio:2025,circuito:'0629A',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:8987,porcentaje:25.62,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-629A-fit',anio:2025,circuito:'0629A',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:2965,porcentaje:8.45,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-629B-fp',anio:2025,circuito:'0629B',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:155332,porcentaje:59.23,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-629B-lla',anio:2025,circuito:'0629B',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:6092,porcentaje:23.23,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-629B-fit',anio:2025,circuito:'0629B',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:1968,porcentaje:7.50,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-630-fp',anio:2025,circuito:'0630',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:7574,porcentaje:34.74,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-630-lla',anio:2025,circuito:'0630',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:9095,porcentaje:41.72,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-630-fit',anio:2025,circuito:'0630',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:2189,porcentaje:10.04,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631-fp',anio:2025,circuito:'0631',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:8678,porcentaje:44.75,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631-lla',anio:2025,circuito:'0631',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:6536,porcentaje:33.65,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631-fit',anio:2025,circuito:'0631',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:1637,porcentaje:8.44,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631A-fp',anio:2025,circuito:'0631A',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:14755,porcentaje:54.18,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631A-lla',anio:2025,circuito:'0631A',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:7613,porcentaje:27.95,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631A-fit',anio:2025,circuito:'0631A',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:1882,porcentaje:6.91,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631B-fp',anio:2025,circuito:'0631B',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:2294,porcentaje:36.45,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631B-lla',anio:2025,circuito:'0631B',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:2806,porcentaje:44.59,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631B-fit',anio:2025,circuito:'0631B',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:479,porcentaje:7.61,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631C-fp',anio:2025,circuito:'0631C',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:8598,porcentaje:56.29,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631C-lla',anio:2025,circuito:'0631C',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:3894,porcentaje:25.49,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631C-fit',anio:2025,circuito:'0631C',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:1144,porcentaje:7.49,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631D-fp',anio:2025,circuito:'0631D',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:13520,porcentaje:54.99,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631D-lla',anio:2025,circuito:'0631D',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:6682,porcentaje:27.18,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-631D-fit',anio:2025,circuito:'0631D',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:1799,porcentaje:7.31,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-632-fp',anio:2025,circuito:'0632',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:3007,porcentaje:39.78,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-632-lla',anio:2025,circuito:'0632',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:3015,porcentaje:39.88,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-632-fit',anio:2025,circuito:'0632',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:624,porcentaje:8.25,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-632A-fp',anio:2025,circuito:'0632A',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:3929,porcentaje:44.92,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-632A-lla',anio:2025,circuito:'0632A',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:3006,porcentaje:34.36,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-632A-fit',anio:2025,circuito:'0632A',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:750,porcentaje:8.57,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-632B-fp',anio:2025,circuito:'0632B',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:964,porcentaje:37.40,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-632B-lla',anio:2025,circuito:'0632B',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:1013,porcentaje:39.30,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-632B-fit',anio:2025,circuito:'0632B',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:268,porcentaje:10.39,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-633-fp',anio:2025,circuito:'0633',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:15339,porcentaje:41.53,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-633-lla',anio:2025,circuito:'0633',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:13880,porcentaje:37.58,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-633-fit',anio:2025,circuito:'0633',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:2867,porcentaje:7.76,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-634-fp',anio:2025,circuito:'0634',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:7872,porcentaje:44.49,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-634-lla',anio:2025,circuito:'0634',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:6309,porcentaje:35.65,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-634-fit',anio:2025,circuito:'0634',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:1488,porcentaje:8.41,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635-fp',anio:2025,circuito:'0635',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:39616,porcentaje:63.24,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635-lla',anio:2025,circuito:'0635',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:13183,porcentaje:21.04,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635-fit',anio:2025,circuito:'0635',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:4445,porcentaje:7.09,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635A-fp',anio:2025,circuito:'0635A',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:38002,porcentaje:59.98,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635A-lla',anio:2025,circuito:'0635A',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:14394,porcentaje:22.72,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635A-fit',anio:2025,circuito:'0635A',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:4578,porcentaje:7.22,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635B-fp',anio:2025,circuito:'0635B',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:45483,porcentaje:60.31,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635B-lla',anio:2025,circuito:'0635B',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:17298,porcentaje:22.93,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635B-fit',anio:2025,circuito:'0635B',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:5583,porcentaje:7.40,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635C-fp',anio:2025,circuito:'0635C',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:22831,porcentaje:62.65,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635C-lla',anio:2025,circuito:'0635C',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:7860,porcentaje:21.56,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635C-fit',anio:2025,circuito:'0635C',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:2535,porcentaje:6.95,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635D-fp',anio:2025,circuito:'0635D',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:19492,porcentaje:63.01,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635D-lla',anio:2025,circuito:'0635D',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:6532,porcentaje:21.11,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635D-fit',anio:2025,circuito:'0635D',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:2012,porcentaje:6.50,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635E-fp',anio:2025,circuito:'0635E',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:18449,porcentaje:62.38,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635E-lla',anio:2025,circuito:'0635E',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:6434,porcentaje:21.75,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635E-fit',anio:2025,circuito:'0635E',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:1826,porcentaje:6.17,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635F-fp',anio:2025,circuito:'0635F',categoria:'concejales',espacio_clave:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',votos:295,porcentaje:42.02,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635F-lla',anio:2025,circuito:'0635F',categoria:'concejales',espacio_clave:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',votos:279,porcentaje:39.74,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'},
  {id:'2025-635F-fit',anio:2025,circuito:'0635F',categoria:'concejales',espacio_clave:'fit-u',partido_nombre:'Frente de Izquierda de los Trabajadores',partido_color:'#D34A4A',votos:53,porcentaje:7.54,fuente:'Google My Maps · Escrutinio 2025',verificado:true,tipo_eleccion:'general'}
];

function calcularBancasDHondt(filas: ResultadoComparativo[], bancasARepartir: number) {
  const votos = filas.filter(x => Number(x.votos) > 0).map(x => ({ clave:x.espacio_clave, nombre:x.partido_nombre, color:x.partido_color, votos:Number(x.votos), bancas:0 }));
  for (let i=0;i<bancasARepartir;i++) {
    const ganador=votos.reduce<(typeof votos)[number]|null>((mejor,actual)=>!mejor||actual.votos/(actual.bancas+1)>mejor.votos/(mejor.bancas+1)?actual:mejor,null);
    if(ganador) ganador.bancas++;
  }
  return votos.filter(x=>x.bancas>0).sort((a,b)=>b.bancas-a.bancas);
}

const COMPOSICION_INICIAL_CONCEJALES = [
  { clave: 'fuerza-patria', nombre: 'Unión por la Patria', aliases: ['unionporlapatria', 'fuerzapatria', 'frentedetodos', 'patriaporlaunion', 'up', 'fp'], actuales: 15, enJuego: 7, conserva: 8, color: '#38BDF8' },
  { clave: 'la-libertad-avanza', nombre: 'La Libertad Avanza', aliases: ['lalibertadavanza', 'lla'], actuales: 7, enJuego: 3, conserva: 4, color: '#8B2BCB' },
  { clave: 'juntos-por-el-cambio', nombre: 'Juntos por el Cambio', aliases: ['juntosporelcambio', 'jxc'], actuales: 2, enJuego: 2, conserva: 0, color: '#E7C500' },
] as const;
function numeroAR(valor: number) {
  return new Intl.NumberFormat('es-AR').format(valor);
}

function claveComparativaElectoral(nombre: string, clave?: string) {
  const texto = normalizarNombreColegio(`${nombre} ${clave || ''}`);
  if (texto.includes('blanco')) return '__blancos';
  if (texto.includes('nulo')) return '__nulos';
  if (texto.includes('fuerzapatria') || texto.includes('unionporlapatria') || texto.includes('frentedetodos') || texto.includes('unidadciudadana')) return 'fuerza-patria';
  if (texto.includes('lalibertadavanza') || texto.includes('avanzalibertad')) return 'la-libertad-avanza';
  if (texto.includes('juntosporelcambio') || texto.includes('juntosporcambio')) return 'juntos-por-el-cambio';
  if (texto.includes('frentedeizquierda') || texto.includes('trabajadoresunidad') || texto.includes('fitu') || texto.includes('fitunidad')) return 'fit-u';
  return clave || texto;
}

function variacionPuntosPorcentuales(actual: number, referencia?: ResultadoComparativo | null) {
  return referencia && referencia.votos_informados !== false ? actual - Number(referencia.porcentaje) : null;
}

function etiquetaVariacionPp(variacion: number) {
  const valor = Math.abs(variacion) < 0.05 ? 0 : variacion;
  return `${valor > 0 ? '+' : ''}${valor.toFixed(1)} pp`;
}

// Comparación municipal de cargos ejecutivos y legislativos provinciales: elección general 2023.
// Partidos: porcentaje sobre votos positivos. Blancos y nulos: porcentaje sobre el total de votos.
const RESULTADOS_2023_CARGOS: Record<'gobernador'|'senadores'|'intendente', Record<string, number>> = {
  gobernador: { 'fuerza-patria': 54.72, 'la-libertad-avanza': 22.73, 'juntos-por-el-cambio': 17.63, 'fit-u': 4.93, '__blancos': 7.9, '__nulos': 0.50 },
  senadores: { 'fuerza-patria': 54.49, 'la-libertad-avanza': 22.77, 'juntos-por-el-cambio': 17.66, 'fit-u': 5.08, '__blancos': 8.4, '__nulos': 0.50 },
  intendente: { 'fuerza-patria': 53.68, 'la-libertad-avanza': 22.39, 'juntos-por-el-cambio': 18.47, 'fit-u': 5.45, '__blancos': 10.0, '__nulos': 0.51 },
};

function textoError(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object') {
    const detalle = error as { message?: unknown; details?: unknown; hint?: unknown };
    const partes = [detalle.message, detalle.details, detalle.hint]
      .filter((parte) => typeof parte === 'string' && parte.trim())
      .map((parte) => String(parte).trim());
    if (partes.length) return partes.join(' · ');
  }
  return fallback;
}

async function textoErrorFuncion(error: unknown, fallback: string) {
  if (error && typeof error === 'object' && 'context' in error) {
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) {
      try {
        const body = await context.clone().json() as { error?: unknown; message?: unknown };
        if (typeof body.error === 'string' && body.error.trim()) return body.error;
        if (typeof body.message === 'string' && body.message.trim()) return body.message;
      } catch {
        // Si la respuesta no trae JSON, usamos el mensaje original.
      }
    }
  }
  return textoError(error, fallback);
}

export default function Elecciones2027() {
  const [vista, setVista] = useState<'participacion' | 'municipio' | 'circuitos' | 'colegios' | 'comparativas' | 'mesas'>('municipio');
  const [mapaPrincipal, setMapaPrincipal] = useState<'municipio' | 'circuitos' | 'colegios' | 'mesas'>('municipio');
  const [panelPublico, setPanelPublico] = useState<'participacion' | 'escrutinio'>('escrutinio');
  const [mesaCircuitoFiltro, setMesaCircuitoFiltro] = useState('');
  const [mesaColegioFiltro, setMesaColegioFiltro] = useState('');
  const [mesaSeleccionadaPublica, setMesaSeleccionadaPublica] = useState('');
  const [resultadosHistoricos, setResultadosHistoricos] = useState<ResultadoComparativo[]>([]);
  const [bancasHistoricas, setBancasHistoricas] = useState<BancaComparativa[]>([]);
  const [historicoTerritorio, setHistoricoTerritorio] = useState<'TOTAL'|'CIRCUITO'>('TOTAL');
  const [modoComparativa, setModoComparativa] = useState<'resultados'|'graficos'>('resultados');
  const [historicoAnio, setHistoricoAnio] = useState('2025');
  const [historicoTipo, setHistoricoTipo] = useState('provincial');
  const [historicoCircuito, setHistoricoCircuito] = useState('');
  const [historicoElecciones, setHistoricoElecciones] = useState<string[]>(['2023|general','2025|general']);
  const [historicoFuerzas, setHistoricoFuerzas] = useState<string[]>([]);
  const [historicoOtraFuerza, setHistoricoOtraFuerza] = useState('');
  const [comparativaCategoria, setComparativaCategoria] = useState<'concejales'|'consejeros_escolares'>('concejales');
  const [comparativaOrganismo, setComparativaOrganismo] = useState<'concejo_deliberante'|'consejo_escolar'>('concejo_deliberante');
  const [comparativaAnio, setComparativaAnio] = useState<'2023'|'2025'|'2027'>('2027');
  useEffect(() => {
    let vigente = true;
    const cargarComparativas = async () => {
      const [resultados, bancas] = await Promise.all([
        supabase.from('elecciones_resultados_comparativos').select('*').order('anio').order('partido_nombre'),
        supabase.from('elecciones_bancas_comparativas').select('*').order('anio').order('partido_nombre'),
      ]);
      if (!vigente) return;
      if (!resultados.error && resultados.data) setResultadosHistoricos(resultados.data as ResultadoComparativo[]);
      if (!bancas.error && bancas.data) setBancasHistoricas(bancas.data as BancaComparativa[]);
    };
    void cargarComparativas();
    return () => { vigente = false; };
  }, []);
  const [mostrarLogin, setMostrarLogin] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [colegios, setColegios] = useState<Colegio[]>([]);
  const [mesas, setMesas] = useState<Mesa[]>([]);
  const [partidos, setPartidos] = useState<Partido[]>([]);
  const [reportes, setReportes] = useState<ReportePendiente[]>([]);
  const [edicionEscrutinioAdmin, setEdicionEscrutinioAdmin] = useState<any | null>(null);
  const [guardandoEdicionEscrutinioAdmin, setGuardandoEdicionEscrutinioAdmin] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [municipio, setMunicipio] = useState<FeatureCollection | null>(null);
  const [circuitosGeo, setCircuitosGeo] = useState<FeatureCollection | null>(null);
  const [participacionCircuitos, setParticipacionCircuitos] = useState<Record<string, DatoCircuito>>({});
  const [resultadosCircuitos, setResultadosCircuitos] = useState<Record<string, DatoCircuito>>({});
  const [colegiosPublicos, setColegiosPublicos] = useState<Colegio[]>([]);
  const [mesasPublicas, setMesasPublicas] = useState<Mesa[]>([]);
  const [reportesParticipacionPublicos, setReportesParticipacionPublicos] = useState<any[]>([]);
  const [reportesEscrutinioPublicos, setReportesEscrutinioPublicos] = useState<any[]>([]);
  const [partidosCatalogoPublico, setPartidosCatalogoPublico] = useState<Partido[]>([]);
  const [listasCatalogoPublico, setListasCatalogoPublico] = useState<ListaElectoral[]>([]);
  const [circuitoSeleccionado, setCircuitoSeleccionado] = useState('');
  const [circuitoResultadoSeleccionado, setCircuitoResultadoSeleccionado] = useState('');
  const [mapaEscrutinioAnio, setMapaEscrutinioAnio] = useState<'2025'|'2027'>('2027');
  const [colegioSeleccionadoPublico, setColegioSeleccionadoPublico] = useState('');
  const [colegioPoligonoSeleccionado, setColegioPoligonoSeleccionado] = useState('');
  const [circuitoMapaFiltro, setCircuitoMapaFiltro] = useState('');
  const [busquedaColegio, setBusquedaColegio] = useState('');
  const [mostrarResultadosBusquedaColegio, setMostrarResultadosBusquedaColegio] = useState(false);
  const [errorDatosPublicos, setErrorDatosPublicos] = useState('');
  const [rolElegido, setRolElegido] = useState<'administrador_general' | 'responsable_escuela'>('administrador_general');
  const [errorMunicipio, setErrorMunicipio] = useState('');
  const [colegiosKml, setColegiosKml] = useState<FeatureCollection | null>(null);

  const [cargandoDatos, setCargandoDatos] = useState(true);
  const [actualizandoDatos, setActualizandoDatos] = useState(false);
  const [ultimaActualizacion, setUltimaActualizacion] = useState<Date | null>(null);
  const actualizacionEnCursoRef = useRef(false);
  const cartografiaCargadaRef = useRef(false);
  const [mesaActiva, setMesaActiva] = useState<Mesa | null>(null);
  const [tipoCarga, setTipoCarga] = useState<'participacion' | 'escrutinio' | null>(null);
  const [votantes, setVotantes] = useState('');
  const [franjaHora, setFranjaHora] = useState('12:00');
  const [franjasGuardadas, setFranjasGuardadas] = useState<Record<string, string>>({});
  const [franjaEditando, setFranjaEditando] = useState(false);
  const [cargandoFranjas, setCargandoFranjas] = useState(false);
  const [mesaEditandoElectores, setMesaEditandoElectores] = useState<string | null>(null);
  const [votantesUltimoRegistro, setVotantesUltimoRegistro] = useState<number | null>(null);
  const [horaUltimoRegistro, setHoraUltimoRegistro] = useState('');
  const [escrutinioGuardado, setEscrutinioGuardado] = useState<EscrutinioCargaGuardado | null>(null);
  const [escrutinioEditando, setEscrutinioEditando] = useState(false);
  const [escrutinioDeOtraCuenta, setEscrutinioDeOtraCuenta] = useState(false);
  const [, setVotos] = useState<Record<string, string>>({});
  const [, setBlancos] = useState('0');
  const [, setNulos] = useState('0');
  const [votosPorCategoria, setVotosPorCategoria] = useState<Record<string, Record<string, string>>>({ gobernador: {}, senadores: {}, intendente: {}, concejales: {} });
  const [blancosPorCategoria, setBlancosPorCategoria] = useState<Record<string, string>>({ gobernador: '0', senadores: '0', intendente: '0', concejales: '0' });
  const [nulosPorCategoria, setNulosPorCategoria] = useState<Record<string, string>>({ gobernador: '0', senadores: '0', intendente: '0', concejales: '0' });
  const [fotoActa, setFotoActa] = useState<File | null>(null);
  const [estadoConexion, setEstadoConexion] = useState<'comprobando' | 'conectado' | 'error'>('comprobando');
  const [seccionAdmin, setSeccionAdmin] = useState<'inicio' | 'responsables' | 'usuarios' | 'partidos' | 'colegios' | 'colegios-mesas' | 'escrutinio'>('inicio');
  const [pestanaColegiosMesas, setPestanaColegiosMesas] = useState<'colegios' | 'mesas'>('colegios');
  const [directorioColegiosAdmin, setDirectorioColegiosAdmin] = useState<Array<{ id: string; nombre: string; circuito: string | null; activo: boolean }>>([]);
  const [directorioMesasAdmin, setDirectorioMesasAdmin] = useState<Array<{ id: string; numero: number; electores_habilitados: number; colegio_id: string; activo: boolean; colegio_nombre: string; circuito: string | null }>>([]);
  const [responsablesPorColegioAdmin, setResponsablesPorColegioAdmin] = useState<Record<string, Array<{ nombre: string; email: string }>>>({});
  const [cargandoDirectorioAdmin, setCargandoDirectorioAdmin] = useState(false);
  const [filtroCircuitoMesasAdmin, setFiltroCircuitoMesasAdmin] = useState('');
  const [filtroColegioMesasAdmin, setFiltroColegioMesasAdmin] = useState('');
  const [filtroResponsableColegioAdmin, setFiltroResponsableColegioAdmin] = useState<'todos' | 'con' | 'sin'>('todos');
  const [filtroResponsableMesaAdmin, setFiltroResponsableMesaAdmin] = useState<'todos' | 'con' | 'sin'>('todos');
  const [mesaDirectorioEditandoId, setMesaDirectorioEditandoId] = useState<string | null>(null);
  const [mesaDirectorioNumero, setMesaDirectorioNumero] = useState('');
  const [mesaDirectorioElectores, setMesaDirectorioElectores] = useState('');
  const [colegioEditandoId, setColegioEditandoId] = useState<string | null>(null);
  const [colegioNombreEditado, setColegioNombreEditado] = useState('');
  const [guardandoColegio, setGuardandoColegio] = useState<string | null>(null);
  const [colegioMesasEditandoId, setColegioMesasEditandoId] = useState<string | null>(null);
  const [configuracionMesasColegio, setConfiguracionMesasColegio] = useState<Record<string, MesaAdminConfiguracion[]>>({});
  const [guardandoConfiguracionColegio, setGuardandoConfiguracionColegio] = useState<string | null>(null);
  const [responsableAsignarPorColegio, setResponsableAsignarPorColegio] = useState<Record<string, string>>({});
  const [colegioAsignarResponsableAbierto, setColegioAsignarResponsableAbierto] = useState<string | null>(null);
  const [cantidadColegiosActivos, setCantidadColegiosActivos] = useState(0);
  const [, setCantidadColegiosCartografiados] = useState(0);
  const [, setCantidadMesasActivas] = useState(0);
  const [guardandoAltaResponsable, setGuardandoAltaResponsable] = useState(false);
  const [cuentaCreadaEmail, setCuentaCreadaEmail] = useState('');
  const [responsablePassword, setResponsablePassword] = useState('');
  const [confirmarResponsablePassword, setConfirmarResponsablePassword] = useState('');
  const [usuariosAdmin, setUsuariosAdmin] = useState<UsuarioAdmin[]>([]);
  const [busquedaResponsables, setBusquedaResponsables] = useState('');
  const [busquedaColegios, setBusquedaColegios] = useState('');
  const [cargandoUsuariosAdmin, setCargandoUsuariosAdmin] = useState(false);
  const [usuarioPasswordEditando, setUsuarioPasswordEditando] = useState<string | null>(null);
  const [usuarioDatosEditando, setUsuarioDatosEditando] = useState<string | null>(null);
  const [nombreUsuarioEditado, setNombreUsuarioEditado] = useState('');
  const [emailUsuarioEditado, setEmailUsuarioEditado] = useState('');
  const [guardandoDatosUsuario, setGuardandoDatosUsuario] = useState<string | null>(null);
  const [nuevaPasswordUsuario, setNuevaPasswordUsuario] = useState('');
  const [confirmarNuevaPasswordUsuario, setConfirmarNuevaPasswordUsuario] = useState('');
  const [guardandoPasswordUsuario, setGuardandoPasswordUsuario] = useState<string | null>(null);
  const [usuarioMesasEditando, setUsuarioMesasEditando] = useState<string | null>(null);
  const [configuracionMesasUsuario, setConfiguracionMesasUsuario] = useState<Record<string, MesaAdminConfiguracion[]>>({});
  const [guardandoMesasUsuario, setGuardandoMesasUsuario] = useState<string | null>(null);
  const [usuarioEliminarConfirmando, setUsuarioEliminarConfirmando] = useState<string | null>(null);
  const [confirmacionEliminarUsuario, setConfirmacionEliminarUsuario] = useState('');
  const [asignacionEliminarConfirmando, setAsignacionEliminarConfirmando] = useState<string | null>(null);
  const [mesaEliminarConfirmando, setMesaEliminarConfirmando] = useState<string | null>(null);
  const [confirmacionEliminarMesa, setConfirmacionEliminarMesa] = useState('');
  const [eliminandoElemento, setEliminandoElemento] = useState<string | null>(null);
  const [pestanaEscrutinio, setPestanaEscrutinio] = useState<'carga' | 'pendientes' | 'publicados'>('carga');
  const [circuitoDashboard, setCircuitoDashboard] = useState('');
  const [categoriaDashboard, setCategoriaDashboard] = useState<'gobernador'|'senadores'|'intendente'|'concejales'>('gobernador');
  const [categoriaPublica, setCategoriaPublica] = useState<'gobernador'|'senadores'|'intendente'|'concejales'>('gobernador');
  const [vistaConcejales, setVistaConcejales] = useState<'escrutinio' | 'composicion'>('escrutinio');
  const [responsableNombre, setResponsableNombre] = useState('');
  const [responsableEmail, setResponsableEmail] = useState('');
  const [responsableColegio, setResponsableColegio] = useState('');
  const [responsableCantidadMesas, setResponsableCantidadMesas] = useState('1');
  const [responsableMesasConfig, setResponsableMesasConfig] = useState<MesaConfiguracion[]>([{ numero: '1' }]);
  const [electoresPorMesa, setElectoresPorMesa] = useState<Record<string, string>>({});
  const [guardandoElectoresMesa, setGuardandoElectoresMesa] = useState<string | null>(null);
  const [partidoNombre, setPartidoNombre] = useState('');
  const [partidoSigla, setPartidoSigla] = useState('');
  const [partidoColor, setPartidoColor] = useState('#2563eb');
  const [candidatoGobernador, setCandidatoGobernador] = useState('');
  const [candidatoSenador, setCandidatoSenador] = useState('');
  const [candidatoIntendente, setCandidatoIntendente] = useState('');
  const [candidatoConcejal, setCandidatoConcejal] = useState('');
  const [guardandoPartido, setGuardandoPartido] = useState(false);
  const [partidoEditandoId, setPartidoEditandoId] = useState<string | null>(null);
  const [modalidadElectoral, setModalidadElectoral] = useState<'general' | 'paso'>('general');
  const [modalidadPendiente, setModalidadPendiente] = useState<'general' | 'paso'>('general');
  const [guardandoModalidad, setGuardandoModalidad] = useState(false);
  const [listasElectorales, setListasElectorales] = useState<ListaElectoral[]>([]);
  const [listaPartidoId, setListaPartidoId] = useState('');
  const [listaNombre, setListaNombre] = useState('');
  const [listaSigla, setListaSigla] = useState('');
  const [listaCandidatoGobernador, setListaCandidatoGobernador] = useState('');
  const [listaCandidatoSenador, setListaCandidatoSenador] = useState('');
  const [listaCandidatoIntendente, setListaCandidatoIntendente] = useState('');
  const [listaCandidatoConcejal, setListaCandidatoConcejal] = useState('');
  const [filtroListasPartidoId, setFiltroListasPartidoId] = useState('');
  const [listaColor, setListaColor] = useState('#7c3aed');
  const [guardandoLista, setGuardandoLista] = useState(false);
  const [listaEditandoId, setListaEditandoId] = useState<string | null>(null);
  const [adminPartidosVista, setAdminPartidosVista] = useState<'partidos' | 'listas' | null>(null);
  const [colegioParaRestablecerId, setColegioParaRestablecerId] = useState('');

  const cambiarCantidadMesasResponsable = (valor: string) => {
    setResponsableCantidadMesas(valor);
        const cantidad = Number(valor);
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 100) {
      setResponsableMesasConfig([]);
      return;
    }
    setResponsableMesasConfig((actuales) =>
      Array.from({ length: cantidad }, (_, index) => actuales[index] ?? ({
        numero: String(index + 1),
      }))
    );
  };

  const actualizarMesaResponsable = (indice: number, campo: keyof MesaConfiguracion, valor: string) => {
        setResponsableMesasConfig((actuales) => actuales.map((mesa, i) =>
      i === indice ? { ...mesa, [campo]: valor } : mesa
    ));
  };

  const crearResponsableEnSupabase = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (perfil?.rol !== 'administrador_general') {
      setMensaje('Solo el Administrador General puede crear responsables.');
      return;
    }
    const cantidad = Number(responsableCantidadMesas);
    if (!responsableNombre.trim() || !responsableEmail.trim() || !responsableColegio) {
      setMensaje('Completá nombre, correo y establecimiento.');
      return;
    }
    if (responsablePassword.length < 12) {
      setMensaje('La contraseña inicial debe tener al menos 12 caracteres.');
      return;
    }
    if (responsablePassword !== confirmarResponsablePassword) {
      setMensaje('Las contraseñas iniciales no coinciden.');
      return;
    }
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 100 || responsableMesasConfig.length !== cantidad) {
      setMensaje('Ingresá una cantidad de mesas válida, entre 1 y 100.');
      return;
    }
    const numeros = responsableMesasConfig.map((mesa) => Number(mesa.numero));
    if (numeros.some((numero) => !Number.isInteger(numero) || numero < 1)) {
      setMensaje('Cada mesa debe tener un número entero mayor que cero.');
      return;
    }
    if (new Set(numeros).size !== numeros.length) {
      setMensaje('No puede haber números de mesa repetidos dentro del mismo establecimiento.');
      return;
    }

    setGuardandoAltaResponsable(true);
    setCuentaCreadaEmail('');
    setMensaje('Creando la cuenta y guardando las mesas en Supabase…');
    try {
      const { data, error: functionError } = await supabase.functions.invoke('dynamic-elecciones-crear-responsable', {
        body: {
          nombre: responsableNombre.trim().replace(/\s+/g, ' '),
          email: responsableEmail.trim().toLowerCase(),
          password: responsablePassword,
          colegio_id: responsableColegio,
          mesas: numeros,
        },
      });
      if (functionError) {
        throw new Error(`No se pudo ejecutar la función segura. Verificá que elecciones-crear-responsable esté desplegada con la versión nueva. ${functionError.message}`);
      }
      if (!data?.success) {
        throw new Error(data?.error || 'La función no confirmó la creación de la cuenta.');
      }
      setCuentaCreadaEmail(responsableEmail.trim().toLowerCase());
      setMensaje(`Cuenta creada para ${responsableEmail.trim()}. Se guardaron ${numeros.length} mesas y la asignación del establecimiento. La contraseña inicial es la que acabás de definir; entregala por un canal privado.`);
      setResponsableNombre('');
      setResponsableEmail('');
      setResponsablePassword('');
      setConfirmarResponsablePassword('');
      await cargarPerfil(perfil.user_id);
      await cargarPublico();
    } catch (err) {
      setMensaje(err instanceof Error ? err.message : 'No se pudo crear el responsable.');
    } finally {
      setGuardandoAltaResponsable(false);
    }
  };

  const cargarColegiosMesasAdmin = useCallback(async () => {
    if (perfil?.rol !== 'administrador_general') return;
    setCargandoDirectorioAdmin(true);
    setMensaje('');
    // Cada directorio se carga por separado: un problema de asignaciones no debe ocultar colegios ni mesas.
    const [colegiosResp, mesasResp, asignacionesResp] = await Promise.all([
      supabase.from('elecciones_colegios').select('id,nombre,circuito,activo').order('circuito').order('nombre'),
      supabase.from('elecciones_mesas').select('id,numero,electores_habilitados,colegio_id,activo').order('colegio_id').order('numero'),
      supabase.from('elecciones_usuario_colegios')
        .select('colegio_id,user_id,elecciones_perfiles!elecciones_usuario_colegios_user_id_fkey(nombre,email,activo)'),
    ]);
    const errores: string[] = [];
    if (colegiosResp.error) errores.push('Colegios: ' + colegiosResp.error.message);
    if (mesasResp.error) errores.push('Mesas: ' + mesasResp.error.message);
    if (asignacionesResp.error) errores.push('Responsables: ' + asignacionesResp.error.message);
    const colegiosData = (colegiosResp.data ?? []) as Array<{id:string;nombre:string;circuito:string|null;activo:boolean}>;
    const colegiosPorId = new Map(colegiosData.map((colegio) => [colegio.id, colegio]));
    if (!colegiosResp.error) setDirectorioColegiosAdmin(colegiosData);
    if (!mesasResp.error) setDirectorioMesasAdmin((mesasResp.data ?? []).map((mesa: any) => ({
      id: String(mesa.id), numero: Number(mesa.numero), electores_habilitados: Number(mesa.electores_habilitados || 0),
      colegio_id: String(mesa.colegio_id), activo: Boolean(mesa.activo),
      colegio_nombre: colegiosPorId.get(String(mesa.colegio_id))?.nombre || 'Colegio no encontrado',
      circuito: colegiosPorId.get(String(mesa.colegio_id))?.circuito || null,
    })));
    if (!asignacionesResp.error) {
      const responsables: Record<string, Array<{nombre:string;email:string}>> = {};
      (asignacionesResp.data ?? []).forEach((asignacion: any) => {
        const perfilResponsable = Array.isArray(asignacion.elecciones_perfiles) ? asignacion.elecciones_perfiles[0] : asignacion.elecciones_perfiles;
        if (!perfilResponsable || perfilResponsable.activo === false) return;
        (responsables[String(asignacion.colegio_id)] ??= []).push({
          nombre: perfilResponsable.nombre || 'Responsable sin nombre',
          email: perfilResponsable.email || '',
        });
      });
      setResponsablesPorColegioAdmin(responsables);
    }
    setMensaje(errores.length ? 'El directorio se cargó parcialmente. ' + errores.join(' · ') : '');
    setCargandoDirectorioAdmin(false);
  }, [perfil]);

  const guardarColegioDirectorio = async (colegioId: string) => {
    const nombre = colegioNombreEditado.trim().replace(/\s+/g, ' ');
    if (nombre.length < 3) { setMensaje('El nombre debe tener al menos 3 caracteres.'); return; }
    setGuardandoColegio(colegioId);
    try {
      const { error } = await supabase.from('elecciones_colegios').update({ nombre }).eq('id', colegioId);
      if (error) throw error;
      setMensaje('Se actualizó el nombre del colegio. Se conservaron circuito, mesas y reportes.');
      setColegioEditandoId(null);
      setColegioNombreEditado('');
      await Promise.all([cargarColegiosMesasAdmin(), cargarPublico(true)]);
    } catch (err) { setMensaje(err instanceof Error ? err.message : 'No se pudo editar el colegio.'); }
    finally { setGuardandoColegio(null); }
  };

  const cambiarEstadoColegioDirectorio = async (colegio: {id:string;nombre:string;activo:boolean}) => {
    const accion = colegio.activo ? 'desactivar' : 'reactivar';
    if (!window.confirm(`¿Querés ${accion} “${colegio.nombre}”? ${colegio.activo ? 'No se borrarán sus mesas, responsables ni reportes; dejará de aparecer en las consultas activas.' : 'Volverá a estar disponible en las consultas activas.'}`)) return;
    try {
      const { error } = await supabase.from('elecciones_colegios').update({ activo: !colegio.activo }).eq('id', colegio.id);
      if (error) throw error;
      setMensaje(`Colegio ${colegio.activo ? 'desactivado' : 'reactivado'}; los datos relacionados se conservaron.`);
      await Promise.all([cargarColegiosMesasAdmin(), cargarPublico(true)]);
    } catch (err) { setMensaje(err instanceof Error ? err.message : 'No se pudo cambiar el estado del colegio.'); }
  };

  const guardarMesaDirectorio = async (mesaId: string) => {
    const numero = Number(mesaDirectorioNumero), electores = Number(mesaDirectorioElectores);
    if (!Number.isInteger(numero) || numero < 1 || !Number.isInteger(electores) || electores < 0) {
      setMensaje('Ingresá un número de mesa válido y una cantidad de electores igual o mayor a cero.'); return;
    }
    const actual = directorioMesasAdmin.find((mesa) => mesa.id === mesaId);
    if (actual && directorioMesasAdmin.some((mesa) => mesa.id !== mesaId && mesa.colegio_id === actual.colegio_id && mesa.numero === numero)) {
      setMensaje('Ese colegio ya tiene otra mesa con ese número. Corregí la numeración antes de guardar.'); return;
    }
    setEliminandoElemento(mesaId);
    setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: { action: 'actualizar_datos_mesa', mesa_id: mesaId, numero, electores_habilitados: electores },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'No se pudo guardar la mesa.');
      setMensaje(data.mensaje || 'Se actualizaron el número de mesa y los electores habilitados.');
      setMesaDirectorioEditandoId(null);
      await Promise.all([cargarColegiosMesasAdmin(), cargarPublico(true)]);
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudo editar la mesa.'));
    } finally { setEliminandoElemento(null); }
  };

  const eliminarMesaDirectorio = async (mesa: {id:string;numero:number;colegio_nombre:string}) => {
    const confirmacion = "ELIMINAR MESA Y SUS REPORTES";
    if (!window.confirm(`¿Eliminar definitivamente la Mesa ${mesa.numero} de ${mesa.colegio_nombre}? Se borrarán sus reportes, votos, horarios y actas. Esta acción no se puede deshacer.`)) return;
    setEliminandoElemento(mesa.id); setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', { body: { action:'eliminar_mesa', mesa_id:mesa.id, confirmacion } });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'No se pudo eliminar la mesa.');
      const { data: restante, error: verifyError } = await supabase.from('elecciones_mesas').select('id').eq('id',mesa.id).maybeSingle();
      if (verifyError) throw verifyError;
      if (restante) throw new Error('La mesa todavía existe en la base de datos.');
      setMensaje(data.mensaje || 'Mesa eliminada.');
      await Promise.all([cargarColegiosMesasAdmin(),cargarPublico(true),cargarReportesAdmin()]);
    } catch(err) { setMensaje(await textoErrorFuncion(err,'No se pudo eliminar la mesa.')); }
    finally { setEliminandoElemento(null); }
  };

  const eliminarColegioDirectorio = async (colegio: {id:string;nombre:string}) => {
    if (!window.confirm(`¿Eliminar definitivamente el colegio “${colegio.nombre}”? Solo se permite si no tiene mesas asociadas.`)) return;
    setEliminandoElemento(colegio.id); setMensaje('');
    try {
      const {data,error}=await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios',{body:{action:'eliminar_colegio',colegio_id:colegio.id,confirmacion:'ELIMINAR COLEGIO'}});
      if(error) throw error;
      if(!data?.success) throw new Error(data?.error || 'No se pudo eliminar el colegio.');
      setMensaje(data.mensaje || 'Colegio eliminado.');
      await Promise.all([cargarColegiosMesasAdmin(),cargarPublico(true),cargarUsuariosAdmin()]);
    } catch(err) { setMensaje(await textoErrorFuncion(err,'No se pudo eliminar el colegio.')); }
    finally { setEliminandoElemento(null); }
  };

  const eliminarPartidoPolitico = async (partido: Partido) => {
    if (!window.confirm(`¿Eliminar definitivamente “${partido.nombre}”? Primero deben eliminarse sus listas y no puede tener resultados históricos.`)) return;
    setEliminandoElemento(partido.id); setMensaje('');
    try {
      const {data,error}=await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios',{body:{action:'eliminar_partido',partido_id:partido.id,confirmacion:'ELIMINAR PARTIDO'}});
      if(error) throw error;
      if(!data?.success) throw new Error(data?.error || 'No se pudo eliminar el partido.');
      setPartidos(actuales=>actuales.filter(p=>p.id!==partido.id));
      await cargarPublico(true); setMensaje(data.mensaje || 'Partido eliminado.');
    } catch(err) { setMensaje(await textoErrorFuncion(err,'No se pudo eliminar el partido.')); }
    finally { setEliminandoElemento(null); }
  };

  const eliminarListaElectoral = async (lista: ListaElectoral) => {
    if (!window.confirm(`¿Eliminar definitivamente la lista “${lista.nombre}”? Solo se permite si no tiene resultados históricos vinculados.`)) return;
    setEliminandoElemento(lista.id); setMensaje('');
    try {
      const {data,error}=await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios',{body:{action:'eliminar_lista',lista_id:lista.id,confirmacion:'ELIMINAR LISTA'}});
      if(error) throw error;
      if(!data?.success) throw new Error(data?.error || 'No se pudo eliminar la lista.');
      setListasElectorales(actuales=>actuales.filter(l=>l.id!==lista.id));
      await cargarPublico(true); setMensaje(data.mensaje || 'Lista eliminada.');
    } catch(err) { setMensaje(await textoErrorFuncion(err,'No se pudo eliminar la lista.')); }
    finally { setEliminandoElemento(null); }
  };

  const cambiarEstadoMesaDirectorio = async (mesa: {id:string;numero:number;activo:boolean}) => {
    const accion = mesa.activo ? 'desactivar' : 'reactivar';
    if (!window.confirm(`¿Querés ${accion} la Mesa ${mesa.numero}? No se eliminarán actas, reportes ni resultados vinculados.`)) return;
    setEliminandoElemento(mesa.id);
    setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: { action: 'cambiar_estado_mesa', mesa_id: mesa.id, activo: !mesa.activo },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'La función no confirmó el cambio de estado.');
      const { data: verificada, error: verificacionError } = await supabase
        .from('elecciones_mesas').select('id,activo').eq('id', mesa.id).maybeSingle();
      if (verificacionError) throw new Error('No se pudo verificar el cambio: ' + verificacionError.message);
      if (!verificada || Boolean(verificada.activo) !== !mesa.activo) throw new Error('El estado de la mesa no cambió en la base de datos.');
      setMensaje(`Mesa ${mesa.numero} ${mesa.activo ? 'desactivada' : 'reactivada'} correctamente. Se conservaron sus registros históricos.`);
      await Promise.all([cargarColegiosMesasAdmin(), cargarPublico(true)]);
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudo cambiar el estado de la mesa.'));
    } finally {
      setEliminandoElemento(null);
    }
  };

  const cargarUsuariosAdmin = useCallback(async () => {
    if (perfil?.rol !== 'administrador_general') return;
    setCargandoUsuariosAdmin(true);
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: { action: 'listar' },
      });
      if (invokeError) throw new Error(invokeError.message);
      if (!data?.success) throw new Error(data?.error || 'No se pudo cargar el listado de usuarios.');
      setUsuariosAdmin((data.usuarios ?? []) as UsuarioAdmin[]);
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudo cargar el listado de usuarios.'));
    } finally {
      setCargandoUsuariosAdmin(false);
    }
  }, [perfil]);

  useEffect(() => {
    if (perfil?.rol === 'administrador_general' && seccionAdmin === 'colegios-mesas') void Promise.all([cargarColegiosMesasAdmin(), cargarUsuariosAdmin()]);
  }, [perfil, seccionAdmin, cargarColegiosMesasAdmin]);

  useEffect(() => {
    if (perfil?.rol === 'administrador_general' && (seccionAdmin === 'usuarios' || seccionAdmin === 'colegios')) {
      void cargarUsuariosAdmin();
    }
  }, [perfil, seccionAdmin, cargarUsuariosAdmin]);

  const guardarPasswordUsuario = async (userId: string) => {
    if (nuevaPasswordUsuario.length < 12) {
      setMensaje('La nueva contraseña debe tener al menos 12 caracteres.');
      return;
    }
    if (nuevaPasswordUsuario !== confirmarNuevaPasswordUsuario) {
      setMensaje('Las nuevas contraseñas no coinciden.');
      return;
    }
    setGuardandoPasswordUsuario(userId);
    setMensaje('');
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: { action: 'cambiar_password', user_id: userId, password: nuevaPasswordUsuario },
      });
      if (invokeError) throw new Error(invokeError.message);
      if (!data?.success) throw new Error(data?.error || 'No se pudo cambiar la contraseña.');
      setUsuarioPasswordEditando(null);
      setNuevaPasswordUsuario('');
      setConfirmarNuevaPasswordUsuario('');
      setMensaje('La contraseña se actualizó correctamente.');
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudo cambiar la contraseña.'));
    } finally {
      setGuardandoPasswordUsuario(null);
    }
  };

  const guardarDatosResponsable = async (userId: string) => {
    const nombre = nombreUsuarioEditado.trim().replace(/\\s+/g, ' ');
    const email = emailUsuarioEditado.trim().toLowerCase();
    if (nombre.length < 2 || nombre.length > 120) {
      setMensaje('El nombre debe tener entre 2 y 120 caracteres.');
      return;
    }
    if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) {
      setMensaje('Ingresá un correo electrónico válido.');
      return;
    }
    setGuardandoDatosUsuario(userId);
    setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: { action: 'actualizar_datos_responsable', user_id: userId, nombre, email },
      });
      if (error) throw new Error(error.message);
      if (!data?.success) throw new Error(data?.error || 'No se pudieron actualizar los datos del responsable.');
      setUsuariosAdmin((actuales) => actuales.map((u) => u.user_id === userId ? { ...u, nombre, email } : u));
      setUsuarioDatosEditando(null);
      setMensaje(data.mensaje || 'Se actualizaron los datos del responsable.');
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudieron actualizar los datos del responsable.'));
    } finally {
      setGuardandoDatosUsuario(null);
    }
  };

  const guardarConfiguracionMesasDeUsuario = async (userId: string, colegioId: string) => {
    const key = `${userId}:${colegioId}`;
    const configuracion = configuracionMesasUsuario[key] ?? [];
    const mesas = configuracion.map((mesa) => ({
      id: mesa.id,
      numero: Number(mesa.numero),
    }));

    if (mesas.length < 1 || mesas.length > 100) {
      setMensaje('El colegio debe tener entre 1 y 100 mesas.');
      return;
    }
    if (mesas.some((mesa) => !Number.isInteger(mesa.numero) || mesa.numero < 1 || mesa.numero > 100000)) {
      setMensaje('Cada número de mesa debe ser un entero entre 1 y 100.000.');
      return;
    }
    if (new Set(mesas.map((mesa) => mesa.numero)).size !== mesas.length) {
      setMensaje('Hay números repetidos. Cada mesa del colegio debe tener un número distinto.');
      return;
    }

    setGuardandoMesasUsuario(key);
    setMensaje('');
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: {
          action: 'actualizar_configuracion_mesas',
          user_id: userId,
          colegio_id: colegioId,
          mesas,
        },
      });
      if (invokeError) throw invokeError;
      if (!data?.success) throw new Error(data?.error || 'No se pudo actualizar la configuración de mesas.');
      setMensaje(data.mensaje || 'Se actualizó la configuración de mesas del colegio.');
      setUsuarioMesasEditando(null);
      setConfiguracionMesasUsuario((old) => ({ ...old, [key]: [] }));
      await Promise.all([cargarUsuariosAdmin(), cargarPublico()]);
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudo actualizar la configuración de mesas.'));
    } finally {
      setGuardandoMesasUsuario(null);
    }
  };

  const quitarAsignacionColegio = async (userId: string, colegioId: string) => {
    const key = `${userId}:${colegioId}`;
    setEliminandoElemento(key);
    setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: { action: 'quitar_asignacion_colegio', user_id: userId, colegio_id: colegioId },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'No se pudo quitar el colegio asignado.');
      setMensaje(data.mensaje || 'Se quitó la asignación.');
      setAsignacionEliminarConfirmando(null);
      await cargarUsuariosAdmin();
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudo quitar el colegio asignado.'));
    } finally {
      setEliminandoElemento(null);
    }
  };

  const eliminarResponsable = async (userId: string) => {
    if (confirmacionEliminarUsuario !== 'ELIMINAR CUENTA') {
      setMensaje('Escribí exactamente ELIMINAR CUENTA para confirmar.');
      return;
    }
    setEliminandoElemento(userId);
    setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: {
          action: 'eliminar_responsable',
          user_id: userId,
          confirmacion: confirmacionEliminarUsuario,
        },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'No se pudo eliminar la cuenta.');
      setMensaje(data.mensaje || 'Se eliminó la cuenta del responsable.');
      setUsuarioEliminarConfirmando(null);
      setConfirmacionEliminarUsuario('');
      await Promise.all([cargarUsuariosAdmin(), cargarPublico()]);
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudo eliminar la cuenta.'));
    } finally {
      setEliminandoElemento(null);
    }
  };

  const eliminarMesaDePrueba = async (mesaId: string) => {
    if (confirmacionEliminarMesa !== 'ELIMINAR MESA Y SUS REPORTES') {
      setMensaje('Escribí exactamente ELIMINAR MESA Y SUS REPORTES para confirmar.');
      return;
    }
    setEliminandoElemento(mesaId);
    setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: {
          action: 'eliminar_mesa',
          mesa_id: mesaId,
          confirmacion: confirmacionEliminarMesa,
        },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'No se pudo eliminar la mesa.');
      // Verificar en la base que la fila realmente haya desaparecido antes de informar éxito.
      const { data: mesaRestante, error: verificacionError } = await supabase
        .from('elecciones_mesas').select('id').eq('id', mesaId).maybeSingle();
      if (verificacionError) throw new Error('La eliminación fue solicitada, pero no se pudo verificar el resultado: ' + verificacionError.message);
      if (mesaRestante) throw new Error('Supabase respondió correctamente, pero la mesa todavía existe. No se marcará como eliminada.');
      setConfiguracionMesasUsuario((actual) => Object.fromEntries(
        Object.entries(actual).map(([key, mesas]) => [key, mesas.filter((mesa) => mesa.id !== mesaId)])
      ));
      setDirectorioMesasAdmin((actual) => actual.filter((mesa) => mesa.id !== mesaId));
      setMensaje(data.mensaje || 'Se eliminó la mesa y sus reportes asociados.');
      setMesaEliminarConfirmando(null);
      setConfirmacionEliminarMesa('');
      setUsuarioMesasEditando(null);
      await Promise.all([cargarUsuariosAdmin(), cargarColegiosMesasAdmin(), cargarPublico(true)]);
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudo eliminar la mesa.'));
    } finally {
      setEliminandoElemento(null);
    }
  };

  const cargarPublico = useCallback(async (silencioso = false) => {
    if (!silencioso) setCargandoDatos(true);
    setErrorDatosPublicos('');
    const [mapaResponse, circuitosResponse, partidosResponse, listasResponse, configuracionResponse, colegiosPublicosResponse, mesasPublicasResponse, reportesResponse, participacionResponse] = await Promise.all([
      !silencioso && !cartografiaCargadaRef.current
        ? fetch(municipioUrl).then(async (r) => {
            if (!r.ok) throw new Error(`No se encontró ${municipioUrl}. Colocá el archivo en public/la-matanza-municipio.geojson.`);
            return r.json();
          }).catch((e) => { setErrorMunicipio(e instanceof Error ? e.message : 'No se pudo cargar el polígono municipal.'); return null; })
        : Promise.resolve(null),
      !silencioso && !cartografiaCargadaRef.current
        ? fetch(`${import.meta.env.BASE_URL}circuitos-la-matanza.geojson`).then(async (r) => {
            if (!r.ok) throw new Error('No se encontró public/circuitos-la-matanza.geojson');
            return r.json();
          }).catch((e) => { setMensaje(e instanceof Error ? e.message : 'No se pudo cargar la cartografía de circuitos.'); return null; })
        : Promise.resolve(null),
      (perfil?.rol === 'administrador_general'
        ? supabase.from('elecciones_partidos').select('id,nombre,sigla,color,activo,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal').order('orden').order('nombre')
        : supabase.from('elecciones_partidos').select('id,nombre,sigla,color,activo,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal').eq('activo', true)),
      supabase.from('elecciones_listas').select('id,partido_id,nombre,sigla,candidato_principal,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal,color,activo,orden').order('orden').order('nombre'),
      supabase.from('elecciones_configuracion').select('modalidad').eq('id', 1).maybeSingle(),
      supabase.from('elecciones_colegios').select('id,nombre,nombre_normalizado,identificador_kml,circuito').eq('activo', true).order('nombre'),
      supabase.from('elecciones_mesas').select('id,numero,electores_habilitados,colegio_id').eq('activo', true).order('numero'),
      supabase.from('elecciones_reportes_escrutinio')
        .select('id,mesa_id,creado_en,votos_blancos,votos_nulos,elecciones_escrutinio_partidos(votos,partido_id,elecciones_partidos(id,nombre,color,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal)),elecciones_escrutinio_listas(votos,lista_id,elecciones_listas(id,nombre,sigla,color,candidato_principal,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal,partido_id)),elecciones_escrutinio_categorias(categoria,votos_blancos,votos_nulos,elecciones_escrutinio_categoria_votos(votos,partido_id,lista_id,elecciones_partidos(id,nombre,color,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal),elecciones_listas(id,nombre,sigla,color,candidato_principal,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal,partido_id))),elecciones_mesas(id,numero,colegio_id,elecciones_colegios(id,nombre,nombre_normalizado,identificador_kml,circuito))')
        .eq('estado', 'publicado'),
      supabase.from('elecciones_reportes_participacion')
        .select('id,mesa_id,creado_en,elecciones_participacion_franjas(votantes,hora),elecciones_mesas(id,numero,colegio_id,electores_habilitados,elecciones_colegios(id,nombre,nombre_normalizado,identificador_kml,circuito))')
        .eq('estado', 'publicado'),
    ]);

    if (!silencioso && !cartografiaCargadaRef.current) {
      if (mapaResponse?.features) setMunicipio(mapaResponse);
      if (circuitosResponse?.features) setCircuitosGeo(circuitosResponse);
      fetch(`${import.meta.env.BASE_URL}COLEGIOS%20OCTUBRE%202025.kml`)
        .then((r) => r.ok ? r.text() : Promise.reject(new Error('No se encontró el KML')))
        .then((raw) => setColegiosKml(convertirKml(raw)))
        .catch((e) => setMensaje(e.message || 'No se pudo cargar el KML.'));
      cartografiaCargadaRef.current = true;
    }

    if (!partidosResponse.error && partidosResponse.data) setPartidos(partidosResponse.data as Partido[]);
    if (!listasResponse.error && listasResponse.data) setListasElectorales(listasResponse.data as ListaElectoral[]);
    if (!configuracionResponse.error && configuracionResponse.data?.modalidad) {
      const modalidadGuardada = configuracionResponse.data.modalidad as 'general' | 'paso';
      setModalidadElectoral(modalidadGuardada);
      setModalidadPendiente(modalidadGuardada);
    }
    // El conteo oficial se obtiene desde una vista SQL calculada sobre las tablas reales.
    const { data: resumenDB, error: resumenError } = await supabase
      .from('elecciones_resumen_general')
      .select('colegios_activos,colegios_cartografiados,mesas_activas')
      .maybeSingle();
    if (!resumenError && resumenDB) {
      setCantidadColegiosActivos(Number(resumenDB.colegios_activos || 0));
      setCantidadColegiosCartografiados(Number(resumenDB.colegios_cartografiados || 0));
      setCantidadMesasActivas(Number(resumenDB.mesas_activas || 0));
    }

    if (!colegiosPublicosResponse.error && colegiosPublicosResponse.data) {
      const lista = colegiosPublicosResponse.data as Colegio[];
      setColegiosPublicos(lista);
      setColegioSeleccionadoPublico((actual) => actual && lista.some((c) => c.id === actual) ? actual : (lista[0]?.id || ''));
    } else {
      setColegiosPublicos([]);
    }
    if (!mesasPublicasResponse.error && mesasPublicasResponse.data) {
      setMesasPublicas(mesasPublicasResponse.data as Mesa[]);
    } else {
      setMesasPublicas([]);
    }
    if (!partidosResponse.error && partidosResponse.data) setPartidosCatalogoPublico(partidosResponse.data as Partido[]);
    else setPartidosCatalogoPublico([]);
    if (!listasResponse.error && listasResponse.data) setListasCatalogoPublico(listasResponse.data as ListaElectoral[]);
    else setListasCatalogoPublico([]);
    if (!reportesResponse.error && reportesResponse.data) {
      setReportesEscrutinioPublicos(reportesResponse.data as any[]);
    } else {
      setReportesEscrutinioPublicos([]);
    }
    if (!participacionResponse.error && participacionResponse.data) {
      setReportesParticipacionPublicos(participacionResponse.data as any[]);
    } else {
      setReportesParticipacionPublicos([]);
    }

    const erroresLectura = [
      colegiosPublicosResponse.error,
      mesasPublicasResponse.error,
      reportesResponse.error,
      participacionResponse.error,
      resumenError,
      partidosResponse.error,
      listasResponse.error,
      configuracionResponse.error,
    ].filter(Boolean);
    if (erroresLectura.length) {
      setErrorDatosPublicos('No se pudieron consultar todos los datos públicos. Revisá los permisos de lectura de colegios, mesas y reportes publicados en Supabase.');
    }

    if (!reportesResponse.error && reportesResponse.data) {
      const porCircuito: Record<string, Record<string, { nombre: string; color: string; votos: number }>> = {};
      const votosNoPartidariosPorCircuito: Record<string, { blancos: number; nulos: number }> = {};
      const totales: Record<string, { nombre: string; color: string; votos: number }> = {};
      for (const reporte of reportesResponse.data as any[]) {
        const mesaRel = Array.isArray(reporte.elecciones_mesas) ? reporte.elecciones_mesas[0] : reporte.elecciones_mesas;
        const colegioRel = Array.isArray(mesaRel?.elecciones_colegios) ? mesaRel.elecciones_colegios[0] : mesaRel?.elecciones_colegios;
        const circuito = String(colegioRel?.circuito ?? '').trim();
        if (circuito) {
          if (!porCircuito[circuito]) porCircuito[circuito] = {};
          if (!votosNoPartidariosPorCircuito[circuito]) votosNoPartidariosPorCircuito[circuito] = { blancos: 0, nulos: 0 };
          votosNoPartidariosPorCircuito[circuito].blancos += Number(reporte.votos_blancos || 0);
          votosNoPartidariosPorCircuito[circuito].nulos += Number(reporte.votos_nulos || 0);
        }
        for (const fila of reporte.elecciones_escrutinio_partidos ?? []) {
          const partido = Array.isArray(fila.elecciones_partidos) ? fila.elecciones_partidos[0] : fila.elecciones_partidos;
          if (!partido) continue;
          const key = String(fila.partido_id);
          const cantidad = Number(fila.votos || 0);
          if (!totales[key]) totales[key] = { nombre: partido.nombre, color: partido.color || '#168eae', votos: 0 };
          totales[key].votos += cantidad;
          if (circuito) {
            if (!porCircuito[circuito][key]) porCircuito[circuito][key] = { nombre: partido.nombre, color: partido.color || '#168eae', votos: 0 };
            porCircuito[circuito][key].votos += cantidad;
          }
        }
      }
      const porCircuitoMap: Record<string, DatoCircuito> = {};
      for (const [codigo, partidosCircuito] of Object.entries(porCircuito)) {
        const lista = Object.values(partidosCircuito).sort((a, b) => b.votos - a.votos);
        const votosPartidarios = lista.reduce((sum, item) => sum + item.votos, 0);
        const votosNoPartidarios = votosNoPartidariosPorCircuito[codigo] || { blancos: 0, nulos: 0 };
        const totalEscrutado = votosPartidarios + votosNoPartidarios.blancos + votosNoPartidarios.nulos;
        const winner = lista[0];
        if (winner && totalEscrutado > 0) porCircuitoMap[codigo] = {
          circuito: codigo, partido: winner.nombre, color: winner.color,
          votos: winner.votos, porcentaje: winner.votos / totalEscrutado * 100,
        };
      }
      setResultadosCircuitos(porCircuitoMap);
    } else {
      setResultadosCircuitos({});
    }

    if (!participacionResponse.error && participacionResponse.data) {
      const ultimaPorMesa = new Map<string, number>();
      for (const reporte of participacionResponse.data as any[]) {
        const franjas = [...(reporte.elecciones_participacion_franjas ?? [])]
          .sort((a: any, b: any) => String(b.hora).localeCompare(String(a.hora)));
        if (franjas[0] && reporte.mesa_id) ultimaPorMesa.set(String(reporte.mesa_id), Number(franjas[0].votantes || 0));
      }
      const colegiosPorId = new Map((colegiosPublicosResponse.data ?? []).map((colegio: any) => [String(colegio.id), colegio]));
      const acumulados: Record<string, { votantes: number; habilitados: number }> = {};
      for (const mesa of mesasPublicasResponse.data ?? []) {
        const colegio = colegiosPorId.get(String((mesa as any).colegio_id)) as any;
        const circuito = String(colegio?.circuito ?? '').trim();
        if (!circuito) continue;
        if (!acumulados[circuito]) acumulados[circuito] = { votantes: 0, habilitados: 0 };
        acumulados[circuito].habilitados += Number((mesa as any).electores_habilitados || 0);
        acumulados[circuito].votantes += ultimaPorMesa.get(String((mesa as any).id)) || 0;
      }
      const datos: Record<string, DatoCircuito> = {};
      for (const [codigo, dato] of Object.entries(acumulados)) {
        datos[codigo] = {
          circuito: codigo, votantes: dato.votantes, habilitados: dato.habilitados,
          porcentaje: dato.habilitados ? Math.min(100, dato.votantes / dato.habilitados * 100) : 0,
        };
      }
      setParticipacionCircuitos(datos);
    } else {
      setParticipacionCircuitos({});
    }
    if (!silencioso) setCargandoDatos(false);
  }, []);

  useEffect(() => {
    let vigente = true;
    const verificar = async () => {
      const { error: dbError } = await supabase.from('elecciones_partidos').select('id').limit(1);
      if (vigente) setEstadoConexion(dbError ? 'error' : 'conectado');
    };
    verificar().catch(() => vigente && setEstadoConexion('error'));
    cargarPublico();
    return () => { vigente = false; };
  }, [cargarPublico]);

  const cargarPerfil = useCallback(async (userId: string) => {
    const { data: p, error: perfilError } = await supabase
      .from('elecciones_perfiles')
      .select('user_id,email,nombre,rol,activo')
      .eq('user_id', userId)
      .maybeSingle();
    if (perfilError || !p || !p.activo) throw new Error('La cuenta no está habilitada para Elecciones 2027.');

    // El saludo usa el nombre real cargado en elecciones_perfiles.nombre.
    // Si quedó un nombre genérico por una carga anterior, buscamos el nombre de Auth.
    const nombreGuardado = String(p.nombre ?? '').trim();
    const nombreEsRol = /^(administrador general|responsable de escuela)$/i.test(nombreGuardado);
    let nombreVisible = nombreGuardado;
    if (!nombreVisible || nombreEsRol) {
      const { data: authUserData } = await supabase.auth.getUser();
      const metadata = authUserData.user?.user_metadata ?? {};
      const nombreMetadata = String(metadata.full_name ?? metadata.name ?? '').trim();
      const correo = String(p.email ?? authUserData.user?.email ?? '').trim();
      const nombreDesdeCorreo = correo.includes('@')
        ? correo.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (letra) => letra.toUpperCase())
        : '';
      nombreVisible = nombreMetadata || nombreDesdeCorreo || (p.rol === 'responsable_escuela' ? 'Responsable de Escuela' : 'Administrador General');
    }
    setPerfil({ ...p, nombre: nombreVisible } as Perfil);
    if (p.rol === 'responsable_escuela') {
      const { data: asignaciones, error: asignacionError } = await supabase
        .from('elecciones_usuario_colegios')
        .select('colegio_id,elecciones_colegios(id,nombre,nombre_normalizado,identificador_kml,circuito)')
        .eq('user_id', userId);
      if (asignacionError) throw asignacionError;
      const asignados = ((asignaciones ?? []) as unknown as Asignacion[]).map((a) =>
        Array.isArray(a.elecciones_colegios) ? a.elecciones_colegios[0] : a.elecciones_colegios
      ).filter(Boolean) as Colegio[];
      setColegios(asignados);
      const ids = asignados.map((c) => c.id);
      if (ids.length) {
        const { data: mesasData, error: mesasError } = await supabase
          .from('elecciones_mesas')
          .select('id,numero,electores_habilitados,colegio_id')
          .in('colegio_id', ids)
          .eq('activo', true)
          .order('numero');
        if (mesasError) throw mesasError;
        const mesasCargadas = (mesasData ?? []) as Mesa[];
        setMesas(mesasCargadas);
        setElectoresPorMesa(Object.fromEntries(mesasCargadas.map((mesa) => [
          mesa.id, mesa.electores_habilitados > 0 ? String(mesa.electores_habilitados) : '',
        ])));
      } else {
        setMesas([]);
        setElectoresPorMesa({});
      }
    } else {
      const { data: colegiosAdmin, error: colegiosError } = await supabase
        .from('elecciones_colegios')
        .select('id,nombre,nombre_normalizado,identificador_kml,circuito')
        .eq('activo', true)
        .order('circuito', { ascending: true })
        .order('nombre', { ascending: true });
      if (colegiosError) throw colegiosError;
      setColegios((colegiosAdmin ?? []) as Colegio[]);
      setCantidadColegiosActivos((colegiosAdmin ?? []).length);
      setCantidadColegiosCartografiados((colegiosAdmin ?? []).filter((colegio: any) => Boolean(colegio.identificador_kml)).length);
      const { data: resumenAdmin } = await supabase
        .from('elecciones_resumen_general')
        .select('colegios_activos,colegios_cartografiados,mesas_activas')
        .maybeSingle();
      if (resumenAdmin) {
        setCantidadColegiosActivos(Number(resumenAdmin.colegios_activos || 0));
        setCantidadColegiosCartografiados(Number(resumenAdmin.colegios_cartografiados || 0));
        setCantidadMesasActivas(Number(resumenAdmin.mesas_activas || 0));
      }
      setMesas([]);
      setElectoresPorMesa({});
    }
  }, []);

  const cargarReportesAdmin = useCallback(async () => {
    const [part, escr] = await Promise.all([
      supabase.from('elecciones_reportes_participacion')
        .select('id,mesa_id,user_id,estado,creado_en,elecciones_mesas(numero,electores_habilitados,elecciones_colegios(nombre,circuito)),elecciones_participacion_franjas(hora,votantes)')
        .eq('estado', 'pendiente').order('creado_en', { ascending: true }),
      supabase.from('elecciones_reportes_escrutinio')
        .select('id,mesa_id,user_id,estado,creado_en,votos_blancos,votos_nulos,acta_url,elecciones_mesas(numero,electores_habilitados,elecciones_colegios(nombre,circuito)),elecciones_escrutinio_partidos(votos,elecciones_partidos(nombre,sigla,color)),elecciones_escrutinio_categorias(id,categoria,votos_blancos,votos_nulos,elecciones_escrutinio_categoria_votos(id,votos,partido_id,lista_id,elecciones_partidos(nombre,sigla,color),elecciones_listas(nombre,sigla,color,candidato_principal,partido_id)))')
        .eq('estado', 'pendiente').order('creado_en', { ascending: true }),
    ]);
    const userIds = [...new Set([...(part.data ?? []), ...(escr.data ?? [])].map((r: any) => String(r.user_id)).filter(Boolean))];
    const perfilesResponse = userIds.length
      ? await supabase.from('elecciones_perfiles').select('user_id,nombre,email').in('user_id', userIds)
      : { data: [] as any[], error: null };
    const perfilesPorId = new Map((perfilesResponse.data ?? []).map((p: any) => [String(p.user_id), p]));
    const normalizar = (rows: any[] | null, tipo: 'participacion' | 'escrutinio') =>
      (rows ?? []).map((r) => {
        const mesa = Array.isArray(r.elecciones_mesas) ? r.elecciones_mesas[0] : r.elecciones_mesas;
        const colegioRel = mesa?.elecciones_colegios;
        const colegio = Array.isArray(colegioRel) ? colegioRel[0] : colegioRel;
        const responsable = perfilesPorId.get(String(r.user_id));
        const franjas = (r.elecciones_participacion_franjas ?? [])
          .slice().sort((x: any, y: any) => String(x.hora).localeCompare(String(y.hora)));
        const votosPartidos = (r.elecciones_escrutinio_partidos ?? []).map((fila: any) => {
          const partidoRel = fila.elecciones_partidos;
          const partido = Array.isArray(partidoRel) ? partidoRel[0] : partidoRel;
          return partido ? { nombre: partido.nombre, sigla: partido.sigla, color: partido.color, votos: Number(fila.votos || 0) } : null;
        }).filter(Boolean);
        const votosCategorias = (r.elecciones_escrutinio_categorias ?? []).map((categoria: any) => {
          const filas = (categoria.elecciones_escrutinio_categoria_votos ?? []).map((fila: any) => {
            const relacion = fila.elecciones_listas || fila.elecciones_partidos;
            const entidad = Array.isArray(relacion) ? relacion[0] : relacion;
            return entidad ? { id: fila.id, partido_id: fila.partido_id, lista_id: fila.lista_id, nombre: entidad.nombre, sigla: entidad.sigla, color: entidad.color, candidato: entidad.candidato_principal || '', votos: Number(fila.votos || 0) } : null;
          }).filter(Boolean);
          return { id: categoria.id, categoria: categoria.categoria, blancos: Number(categoria.votos_blancos || 0), nulos: Number(categoria.votos_nulos || 0), filas, total: filas.reduce((sum: number, fila: any) => sum + fila.votos, 0) + Number(categoria.votos_blancos || 0) + Number(categoria.votos_nulos || 0) };
        });
        const totalVotos = votosCategorias.length ? Math.max(...votosCategorias.map((categoria: any) => categoria.total)) : votosPartidos.reduce((total: number, fila: any) => total + fila.votos, 0) + Number(r.votos_blancos || 0) + Number(r.votos_nulos || 0);
        return {
          ...r,
          mesa: mesa?.numero,
          colegio: colegio?.nombre,
          circuito: colegio?.circuito,
          electores_habilitados: Number(mesa?.electores_habilitados || 0),
          responsable: responsable?.nombre || responsable?.email || 'Responsable sin identificar',
          franjas,
          votosPartidos,
          votosCategorias,
          totalVotos,
          tipo,
        } as ReportePendiente;
      });
    const reportesNormalizados = [...normalizar(part.data, 'participacion'), ...normalizar(escr.data, 'escrutinio')];
    const reportesConActa = await Promise.all(reportesNormalizados.map(async (reporte: any) => {
      if (reporte.tipo !== 'escrutinio' || !reporte.acta_url) return reporte;
      const { data } = await supabase.storage.from('elecciones-actas').createSignedUrl(reporte.acta_url, 60 * 30);
      return { ...reporte, acta_signed_url: data?.signedUrl || null };
    }));
    setReportes(reportesConActa);
    if (part.error || escr.error || perfilesResponse.error) setMensaje('No se pudieron consultar todos los datos de los reportes pendientes. Revisá las políticas y relaciones de Supabase.');
  }, []);

  useEffect(() => {
    if (perfil?.rol === 'administrador_general') void cargarReportesAdmin();
  }, [perfil, cargarReportesAdmin]);

  const actualizarDatos = useCallback(async () => {
    if (actualizacionEnCursoRef.current || cargando || mesaActiva) return;

    const hayEdicionLocalDeElectores = mesas.some((mesa) => {
      const valorGuardado = mesa.electores_habilitados > 0 ? String(mesa.electores_habilitados) : '';
      return Object.prototype.hasOwnProperty.call(electoresPorMesa, mesa.id)
        && electoresPorMesa[mesa.id] !== valorGuardado;
    });

    actualizacionEnCursoRef.current = true;
    setActualizandoDatos(true);
    try {
      const tareas: Promise<unknown>[] = [cargarPublico(true)];
      // No reemplazar lo que el responsable esté escribiendo en el padrón.
      if (perfil && !hayEdicionLocalDeElectores) tareas.push(cargarPerfil(perfil.user_id));
      if (perfil?.rol === 'administrador_general') tareas.push(cargarReportesAdmin());
      await Promise.all(tareas);
      setUltimaActualizacion(new Date());
    } catch (error) {
      console.warn('No se pudo completar la actualización automática:', textoError(error, 'Error de actualización.'));
    } finally {
      actualizacionEnCursoRef.current = false;
      setActualizandoDatos(false);
    }
  }, [cargando, mesaActiva, mesas, electoresPorMesa, cargarPublico, perfil, cargarPerfil, cargarReportesAdmin]);

  useEffect(() => {
    if (!tipoCarga || !mesaActiva) return;
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const cerrarConEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !cargando) {
        setTipoCarga(null);
        setMesaActiva(null);
        setMensaje('');
      }
    };
    window.addEventListener('keydown', cerrarConEscape);
    return () => {
      document.body.style.overflow = overflowAnterior;
      window.removeEventListener('keydown', cerrarConEscape);
    };
  }, [tipoCarga, mesaActiva, cargando]);

  useEffect(() => {
    // La web pública se sincroniza inmediatamente cuando una carga pasa a estado publicado.
    // Los reportes pendientes nunca disparan una actualización visible.
    const canalPublicaciones = supabase
      .channel('observatorio-reportes-aprobados')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'elecciones_reportes_participacion' },
        (payload) => {
          if ((payload.new as { estado?: string }).estado === 'publicado') {
            void cargarPublico(true);
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'elecciones_reportes_escrutinio' },
        (payload) => {
          if ((payload.new as { estado?: string }).estado === 'publicado') {
            void cargarPublico(true);
          }
        }
      )
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('No se pudo mantener la sincronización en tiempo real de reportes aprobados:', status);
        }
      });

    return () => {
      void supabase.removeChannel(canalPublicaciones);
    };
  }, [cargarPublico]);

  useEffect(() => {
    if (!perfil) return;
    // La actualización periódica queda limitada al Inicio del administrador.
    // Los directorios de Colegios y Mesas deben permanecer estables mientras se editan.
    if (perfil.rol === 'administrador_general' && seccionAdmin !== 'inicio') return;
    if (perfil.rol !== 'administrador_general' && perfil.rol !== 'responsable_escuela') return;
    const intervalo = window.setInterval(() => {
      if (document.visibilityState === 'visible') void actualizarDatos();
    }, 10000);
    return () => window.clearInterval(intervalo);
  }, [actualizarDatos, perfil?.rol, seccionAdmin]);

  useEffect(() => {
    let vigente = true;
    supabase.auth.getSession().then(({ data }) => {
      if (vigente && data.session?.user) cargarPerfil(data.session.user.id).catch(() => undefined);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        setPerfil(null); setColegios([]); setMesas([]); setReportes([]); setElectoresPorMesa({}); setGuardandoElectoresMesa(null); setCantidadColegiosActivos(0);  setCantidadMesasActivas(0);
      }
    });
    return () => { vigente = false; listener.subscription.unsubscribe(); };
  }, [cargarPerfil]);

  const iniciarSesion = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setCargando(true); setError(''); setMensaje('');
    try {
      const { data, error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (authError || !data.user) throw new Error(authError?.message || 'No se pudo iniciar sesión.');
      const { data: perfilIngresado, error: perfilCheckError } = await supabase
        .from('elecciones_perfiles')
        .select('rol,activo')
        .eq('user_id', data.user.id)
        .maybeSingle();
      if (perfilCheckError || !perfilIngresado?.activo) throw new Error('La cuenta no está habilitada.');
      if (perfilIngresado.rol !== rolElegido) {
        await supabase.auth.signOut();
        setPerfil(null);
        throw new Error(rolElegido === 'administrador_general'
          ? 'Esta cuenta no tiene perfil de Administrador General.'
          : 'Esta cuenta no tiene perfil de Responsable de Escuela.');
      }
      await cargarPerfil(data.user.id);
      await cargarPublico(true);
      setMostrarLogin(false); setPassword('');
    } catch (err) {
      await supabase.auth.signOut();
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión.');
    } finally { setCargando(false); }
  };

  const cerrarSesion = async () => {
    await supabase.auth.signOut();
    setPerfil(null); setColegios([]); setMesas([]); setReportes([]); setElectoresPorMesa({}); setCantidadColegiosActivos(0); setCantidadColegiosCartografiados(0); setCantidadMesasActivas(0);
    setMensaje('Sesión cerrada.');
  };

  const iniciarEdicionMesasColegio = (colegioId: string) => {
    const actuales = mesas.filter((mesa) => mesa.colegio_id === colegioId)
      .sort((a, b) => Number(a.numero) - Number(b.numero));
    setConfiguracionMesasColegio((old) => ({
      ...old,
      [colegioId]: actuales.map((mesa) => ({ id: mesa.id, numero: String(mesa.numero), reportes_total: 0 })),
    }));
    setColegioMesasEditandoId(colegioId);
    setMensaje('');
  };

  const guardarConfiguracionColegioAdmin = async (colegio: Colegio) => {
    const configuracion = configuracionMesasColegio[colegio.id] ?? [];
    const numeros = configuracion.map((mesa) => Number(mesa.numero));
    if (configuracion.length < 1 || configuracion.length > 100 ||
        numeros.some((n) => !Number.isInteger(n) || n < 1 || n > 100000) ||
        new Set(numeros).size !== numeros.length) {
      setMensaje('La configuración debe tener entre 1 y 100 mesas, con números enteros y sin repetir.');
      return;
    }
    setGuardandoConfiguracionColegio(colegio.id);
    setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: {
          action: 'actualizar_configuracion_colegio',
          colegio_id: colegio.id,
          nombre: colegio.nombre,
          mesas: configuracion.map((mesa) => ({ id: mesa.id, numero: Number(mesa.numero) })),
        },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'No se pudo guardar la configuración del colegio.');
      setMensaje(data.mensaje || 'Se guardó la configuración del establecimiento.');
      setColegioMesasEditandoId(null);
      setConfiguracionMesasColegio((old) => ({ ...old, [colegio.id]: [] }));
      await cargarPublico();
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudo guardar la configuración del colegio.'));
    } finally {
      setGuardandoConfiguracionColegio(null);
    }
  };

  const asignarColegioDesdeAdmin = async (colegioId: string) => {
    const userId = responsableAsignarPorColegio[colegioId];
    if (!userId) { setMensaje('Seleccioná un responsable antes de asignar el colegio.'); return; }
    setGuardandoConfiguracionColegio(colegioId);
    setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: { action: 'asignar_colegio', user_id: userId, colegio_id: colegioId },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'No se pudo asignar el colegio.');
      setMensaje(data.mensaje || 'Colegio asignado al responsable.');
      setResponsableAsignarPorColegio((old) => ({ ...old, [colegioId]: '' }));
      await Promise.all([cargarUsuariosAdmin(), cargarColegiosMesasAdmin()]);
      setColegioAsignarResponsableAbierto(null);
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudo asignar el colegio.'));
    } finally {
      setGuardandoConfiguracionColegio(null);
    }
  };

  const resetearDatosMesa = async (mesa: (typeof directorioMesasAdmin)[number]) => {
    const confirmar = window.confirm(`¿Restablecer a cero la participación y el escrutinio de la Mesa ${mesa.numero} de ${mesa.colegio_nombre}? Se eliminarán todos los reportes, votos, horarios y actas de esta mesa. Se conservarán la mesa, el colegio, la numeración, los electores habilitados y los responsables.`);
    if (!confirmar) return;
    setEliminandoElemento(mesa.id);
    setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: { action: 'resetear_datos_mesa', mesa_id: mesa.id },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'No se pudieron restablecer los datos de la mesa.');
      setMensaje(data.mensaje || `Se restablecieron los datos de la Mesa ${mesa.numero}.`);
      await Promise.all([cargarColegiosMesasAdmin(), cargarPublico(true), cargarReportesAdmin()]);
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudieron restablecer los datos de la mesa.'));
    } finally {
      setEliminandoElemento(null);
    }
  };

  const resetearDatosColegio = async (colegio: Colegio) => {
    const confirmar = window.confirm(
      `¿Estás seguro de que querés resetear los datos de ${colegio.nombre}? Se eliminarán todos los reportes y resultados de participación y escrutinio de sus mesas. Se conservarán el colegio, las mesas, su numeración, los electores habilitados y los responsables asignados.`
    );
    if (!confirmar) return;
    setGuardandoConfiguracionColegio(colegio.id);
    setMensaje('');
    try {
      const { data, error } = await supabase.functions.invoke('dynamic-elecciones-administrar-usuarios', {
        body: { action: 'resetear_datos_colegio', colegio_id: colegio.id },
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'No se pudieron resetear los datos del establecimiento.');
      setMensaje(data.mensaje || `Se resetearon los datos de ${colegio.nombre}.`);
      await Promise.all([cargarPublico(), cargarUsuariosAdmin(), cargarReportesAdmin()]);
    } catch (err) {
      setMensaje(await textoErrorFuncion(err, 'No se pudieron resetear los datos del establecimiento.'));
    } finally {
      setGuardandoConfiguracionColegio(null);
    }
  };

  const guardarNombreColegio = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const colegioId = colegioEditandoId;
    const nombreNuevo = colegioNombreEditado.trim().replace(/\s+/g, ' ');
    if (!colegioId) return;
    if (nombreNuevo.length < 3) {
      setMensaje('El nombre del establecimiento debe tener al menos 3 caracteres.');
      return;
    }
    const colegioActual = colegios.find((colegio) => colegio.id === colegioId);
    if (!colegioActual) {
      setMensaje('No se encontró el establecimiento que querés editar. Actualizá la lista e intentá nuevamente.');
      return;
    }
    const normalizadoNuevo = normalizarNombreColegio(nombreNuevo);
    const repetido = colegios.some((colegio) =>
      colegio.id !== colegioId && normalizarNombreColegio(colegio.nombre) === normalizadoNuevo
    );
    if (repetido) {
      setMensaje('Ya existe otro establecimiento con ese nombre. Revisá el listado antes de guardar.');
      return;
    }

    setGuardandoColegio(colegioId);
    setMensaje('');
    try {
      // Solo se modifica el nombre visible. identificador_kml permanece intacto.
      const payload = { nombre: nombreNuevo };
      const { data, error: updateError } = await supabase
        .from('elecciones_colegios')
        .update(payload)
        .eq('id', colegioId)
        .select('id,nombre,nombre_normalizado,identificador_kml,circuito')
        .single();
      if (updateError) {
        if (updateError.code === '42501' || /permission|policy|rls/i.test(updateError.message)) {
          throw new Error('Supabase no autorizó el cambio. Ejecutá primero el SQL de permisos para que solo el Administrador General pueda renombrar colegios.');
        }
        throw new Error(updateError.message);
      }
      const actualizado = data as Colegio;
      setColegios((actuales) => actuales.map((colegio) => colegio.id === colegioId ? actualizado : colegio));
      setColegiosPublicos((actuales) => actuales.map((colegio) => colegio.id === colegioId ? actualizado : colegio));
      setColegioEditandoId(null);
      setColegioNombreEditado('');
      setMensaje(`Se actualizó el nombre del establecimiento: ${actualizado.nombre}.`);
      await cargarPublico();
    } catch (err) {
      setMensaje(err instanceof Error ? err.message : 'No se pudo actualizar el nombre del establecimiento.');
    } finally {
      setGuardandoColegio(null);
    }
  };

  const guardarPartidoEnSupabase = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (perfil?.rol !== 'administrador_general') {
      setMensaje('Solo el Administrador General puede administrar partidos.');
      return;
    }
    const nombre = partidoNombre.trim().replace(/\s+/g, ' ');
    const sigla = partidoSigla.trim().toUpperCase();
    if (nombre.length < 3 || !sigla) {
      setMensaje('Ingresá el nombre y la sigla del partido.');
      return;
    }
    const estabaEditando = Boolean(partidoEditandoId);
    setGuardandoPartido(true);
    setMensaje('');
    try {
      const consultaPartido = partidoEditandoId
        ? supabase.from('elecciones_partidos').update({ nombre, sigla, color: partidoColor, candidato_gobernador: candidatoGobernador.trim(), candidato_senador: candidatoSenador.trim(), candidato_intendente: candidatoIntendente.trim(), candidato_concejal: candidatoConcejal.trim() }).eq('id', partidoEditandoId)
        : supabase.from('elecciones_partidos').insert({ nombre, sigla, color: partidoColor, candidato_gobernador: candidatoGobernador.trim(), candidato_senador: candidatoSenador.trim(), candidato_intendente: candidatoIntendente.trim(), candidato_concejal: candidatoConcejal.trim(), activo: true, orden: partidos.length + 1 });
      const { data, error: insertError } = await consultaPartido
        .select('id,nombre,sigla,color,activo,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal')
        .single();
      if (insertError) {
        if (insertError.code === '23505' && !partidoEditandoId) {
          const { data: existentes, error: consultaError } = await supabase.from('elecciones_partidos')
            .select('id,nombre,sigla,color,activo,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal');
          if (consultaError) throw consultaError;
          const existente = (existentes || []).find((p: any) => String(p.nombre || '').trim().toLocaleLowerCase('es') === nombre.toLocaleLowerCase('es') || String(p.sigla || '').trim().toLocaleLowerCase('es') === sigla.toLocaleLowerCase('es'));
          if (!existente) throw new Error('Hay un conflicto de nombre o sigla en la base de datos. Revisá los partidos existentes.');
          const { data: reactivado, error: reactivarError } = await supabase.from('elecciones_partidos')
            .update({ nombre, sigla, color: partidoColor, activo: true, candidato_gobernador: candidatoGobernador.trim(), candidato_senador: candidatoSenador.trim(), candidato_intendente: candidatoIntendente.trim(), candidato_concejal: candidatoConcejal.trim() })
            .eq('id', existente.id)
            .select('id,nombre,sigla,color,activo,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal').single();
          if (reactivarError) throw reactivarError;
          setPartidos(actuales => [...actuales.filter(p => p.id !== existente.id), reactivado as Partido].sort((a,b)=>a.nombre.localeCompare(b.nombre,'es')));
          setPartidoNombre(''); setPartidoSigla(''); setPartidoColor('#168eae');
          setCandidatoGobernador(''); setCandidatoSenador(''); setCandidatoIntendente(''); setCandidatoConcejal(''); setPartidoEditandoId(null);
          await cargarPublico(true);
          setMensaje(`El partido ${nombre} ya estaba registrado pero inactivo. Se reactivó y se guardaron sus candidatos por categoría.`);
          return;
        }
        if (insertError.code === '23505') throw new Error('Ya existe un partido con ese nombre o sigla. Podés editarlo o reactivarlo desde el listado.');

        if (insertError.code === '42501') throw new Error('Supabase no autorizó el alta. Revisá la política de Administrador General.');
        throw insertError;
      }
      setPartidos((actuales) => (partidoEditandoId ? actuales.map((p) => p.id === partidoEditandoId ? data as Partido : p) : [...actuales, data as Partido]).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));
      setPartidoNombre('');
      setPartidoSigla('');
      setPartidoColor('#168eae');
      setCandidatoGobernador(''); setCandidatoSenador(''); setCandidatoIntendente(''); setCandidatoConcejal('');
      setPartidoEditandoId(null);
      await cargarPublico(true);
      setMensaje(estabaEditando ? `Se actualizaron los datos de ${nombre}. Se conservó su identificador para mantener vinculadas las listas y los resultados anteriores.` : `El partido ${nombre} quedó guardado en Supabase y ya está disponible para los responsables.`);
    } catch (err) {
      setMensaje(err instanceof Error ? err.message : 'No se pudo guardar el partido.');
    } finally {
      setGuardandoPartido(false);
    }
  };

  const editarPartido = (partido: Partido) => {
    setPartidoEditandoId(partido.id);
    setPartidoNombre(partido.nombre);
    setPartidoSigla(partido.sigla);
    setPartidoColor(partido.color || '#168eae');
    setCandidatoGobernador(partido.candidato_gobernador || ''); setCandidatoSenador(partido.candidato_senador || ''); setCandidatoIntendente(partido.candidato_intendente || ''); setCandidatoConcejal(partido.candidato_concejal || '');
    setMensaje('Editando partido existente. Al guardar se conserva su vínculo con listas y resultados.');
  };

  const cambiarEstadoPartido = async (partido: Partido) => {
    if (perfil?.rol !== 'administrador_general') return;
    const nuevoActivo = partido.activo === false;
    const accion = nuevoActivo ? 'reactivar' : 'desactivar';
    if (!window.confirm(`¿Querés ${accion} el partido “${partido.nombre}”? No se borrarán sus listas ni resultados históricos.`)) return;
    try {
      const { error } = await supabase.from('elecciones_partidos').update({ activo: nuevoActivo }).eq('id', partido.id);
      if (error) throw error;
      setPartidos((actuales) => actuales.map((p) => p.id === partido.id ? { ...p, activo: nuevoActivo } : p));
      await cargarPublico(true);
      setMensaje(nuevoActivo ? 'Partido reactivado.' : 'Partido desactivado. Se conservaron sus datos históricos.');
    } catch (err) {
      setMensaje(err instanceof Error ? err.message : 'No se pudo cambiar el estado del partido.');
    }
  };

  const guardarModalidadElectoral = async () => {
    if (perfil?.rol !== 'administrador_general' || guardandoModalidad) return;
    setGuardandoModalidad(true);
    setMensaje('');
    try {
      const { data, error } = await supabase.from('elecciones_configuracion')
        .update({ modalidad: modalidadPendiente, actualizado_por: perfil.user_id, actualizado_en: new Date().toISOString() })
        .eq('id', 1).select('modalidad').single();
      if (error) throw error;
      const guardada = data.modalidad as 'general' | 'paso';
      setModalidadElectoral(guardada);
      setModalidadPendiente(guardada);
      await cargarPublico(true);
      setMensaje(guardada === 'paso' ? 'Modalidad PASO confirmada y guardada. Los responsables ya pueden cargar por listas.' : 'Modalidad de elección general confirmada y guardada.');
    } catch (err) {
      setMensaje('No se pudo guardar la modalidad: ' + textoError(err, 'Error de guardado.'));
      setModalidadPendiente(modalidadElectoral);
    } finally {
      setGuardandoModalidad(false);
    }
  };

  const guardarListaElectoral = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (perfil?.rol !== 'administrador_general') return;
    if (!listaPartidoId || !listaNombre.trim() || !listaSigla.trim()) {
      setMensaje('Elegí un partido e ingresá el nombre y número o sigla de la lista.');
      return;
    }
    setGuardandoLista(true); setMensaje('');
    const listaActual = listasElectorales.find((lista) => lista.id === listaEditandoId);
    const identificadorLista = listaSigla.trim().toLocaleUpperCase('es');
    const identificadorDuplicado = listasElectorales.find((lista) =>
      lista.partido_id === listaPartidoId &&
      lista.id !== listaEditandoId &&
      lista.sigla.trim().toLocaleUpperCase('es') === identificadorLista
    );
    if (identificadorDuplicado) {
      setMensaje(`El partido ya tiene una lista con el identificador "${listaSigla.trim()}". Usá un número o identificador distinto para cada lista (por ejemplo, 2, 5 o 10).`);
      setGuardandoLista(false);
      return;
    }
    const candidatoPrincipal = listaCandidatoGobernador.trim() || listaCandidatoSenador.trim() || listaCandidatoIntendente.trim() || listaCandidatoConcejal.trim() || listaActual?.candidato_principal || 'Sin candidatura configurada';
    const payload = {
      partido_id: listaPartidoId,
      nombre: listaNombre.trim(),
      sigla: listaSigla.trim().toUpperCase(),
      candidato_principal: candidatoPrincipal,
      candidato_gobernador: listaCandidatoGobernador.trim() || null,
      candidato_senador: listaCandidatoSenador.trim() || null,
      candidato_intendente: listaCandidatoIntendente.trim() || null,
      candidato_concejal: listaCandidatoConcejal.trim() || null,
      color: listaColor,
      activo: listaActual?.activo ?? true,
      orden: listaActual?.orden ?? (listasElectorales.length + 1)
    };
    try {
      if (listaEditandoId) {
        // La actualización se realiza mediante una función segura que valida
        // el rol administrador y devuelve el UUID sin depender de UPDATE ... RETURNING/RLS.
        const { data: guardada, error } = await supabase.rpc('admin_actualizar_lista_electoral', {
          p_id: listaEditandoId,
          p_partido_id: payload.partido_id,
          p_nombre: payload.nombre,
          p_sigla: payload.sigla,
          p_candidato_principal: payload.candidato_principal,
          p_candidato_gobernador: payload.candidato_gobernador,
          p_candidato_senador: payload.candidato_senador,
          p_candidato_intendente: payload.candidato_intendente,
          p_candidato_concejal: payload.candidato_concejal,
          p_color: payload.color
        });
        if (error) throw error;
        if (!guardada) throw new Error('Supabase no confirmó la actualización de la lista.');
      } else {
        const { data: guardada, error } = await supabase
          .from('elecciones_listas').insert(payload).select('id').single();
        if (error) throw error;
        if (!guardada?.id) throw new Error('Supabase no confirmó el alta de la lista.');
      }
      const { data, error: reloadError } = await supabase.from('elecciones_listas')
        .select('id,partido_id,nombre,sigla,candidato_principal,candidato_gobernador,candidato_senador,candidato_intendente,candidato_concejal,color,activo,orden')
        .order('orden').order('nombre');
      if (reloadError) throw reloadError;
      setListasElectorales((data || []) as ListaElectoral[]);
      setListaPartidoId(''); setListaNombre(''); setListaSigla('');
      setListaCandidatoGobernador(''); setListaCandidatoSenador('');
      setListaCandidatoIntendente(''); setListaCandidatoConcejal('');
      setListaColor('#7c3aed'); setListaEditandoId(null);
      setMensaje('La lista electoral y sus candidaturas quedaron guardadas.');
    } catch (err) {
      const codigo = (err as { code?: string } | null)?.code;
      if (codigo === '23505') {
        setMensaje(`Ese identificador de lista ya está utilizado dentro del partido seleccionado. Cada lista del mismo partido debe tener un número o identificador diferente. No se guardaron cambios.`);
      } else {
        setMensaje(textoError(err, 'No se pudo guardar la lista electoral.'));
      }
    } finally { setGuardandoLista(false); }
  };

  const cambiarEstadoLista = async (lista: ListaElectoral) => {
    const { error } = await supabase.from('elecciones_listas').update({ activo: !lista.activo }).eq('id', lista.id);
    if (error) { setMensaje('No se pudo cambiar el estado: ' + error.message); return; }
    setListasElectorales((actuales) => actuales.map((item) => item.id === lista.id ? { ...item, activo: !item.activo } : item));
    setMensaje(`La lista ${lista.nombre} quedó ${lista.activo ? 'inactiva' : 'activa'}.`);
  };

  const guardarEdicionEscrutinioAdmin = async () => {
    if (!edicionEscrutinioAdmin?.id || edicionEscrutinioAdmin.tipo !== 'escrutinio') return;
    setGuardandoEdicionEscrutinioAdmin(true);
    setMensaje('');
    try {
      for (const categoria of edicionEscrutinioAdmin.votosCategorias || []) {
        const blancos = Number(categoria.blancos);
        const nulos = Number(categoria.nulos);
        if (!categoria.id || !Number.isSafeInteger(blancos) || blancos < 0 || !Number.isSafeInteger(nulos) || nulos < 0) {
          throw new Error('Revisá los votos en blanco y nulos: deben ser números enteros no negativos.');
        }
        const { error: categoriaError } = await supabase.from('elecciones_escrutinio_categorias')
          .update({ votos_blancos: blancos, votos_nulos: nulos, actualizado_en: new Date().toISOString() })
          .eq('id', categoria.id);
        if (categoriaError) throw categoriaError;
        for (const fila of categoria.filas || []) {
          const votos = Number(fila.votos);
          if (!fila.id || !Number.isSafeInteger(votos) || votos < 0) {
            throw new Error('Revisá los votos de las listas o partidos: deben ser números enteros no negativos.');
          }
          const { error: votoError } = await supabase.from('elecciones_escrutinio_categoria_votos')
            .update({ votos }).eq('id', fila.id).eq('categoria_id', categoria.id);
          if (votoError) throw votoError;
        }
      }
      setEdicionEscrutinioAdmin(null);
      await Promise.all([cargarReportesAdmin(), cargarPublico(true)]);
      setMensaje('Los resultados del escrutinio fueron modificados correctamente. El reporte continúa pendiente de aprobación.');
    } catch (err) {
      setMensaje('No se pudieron guardar las modificaciones: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setGuardandoEdicionEscrutinioAdmin(false);
    }
  };

  const aprobarReporte = async (r: ReportePendiente) => {
    setMensaje('');
    const tabla = r.tipo === 'participacion' ? 'elecciones_reportes_participacion' : 'elecciones_reportes_escrutinio';
    const { data, error: updateError } = await supabase.from(tabla)
      .update({ estado: 'publicado', actualizado_en: new Date().toISOString() })
      .eq('id', r.id).eq('estado', 'pendiente').select('id,estado').maybeSingle();
    if (updateError) { setMensaje(`No se pudo aprobar: ${updateError.message}`); return; }
    if (!data || data.estado !== 'publicado') {
      setMensaje('No se confirmó la publicación. Actualizá los reportes y verificá los permisos de administración.');
      return;
    }
    await Promise.all([cargarReportesAdmin(), cargarPublico(true)]);
    setMensaje('Reporte aprobado y publicado. El avance territorial y municipal fue actualizado.');
  };

  const guardarElectoresMesa = async (mesa: Mesa) => {
    const valor = (electoresPorMesa[mesa.id] ?? '').trim();
    const cantidad = Number(valor);
    if (!valor || !Number.isSafeInteger(cantidad) || cantidad < 1) {
      setMensaje(`Ingresá una cantidad válida de electores habilitados para la Mesa ${mesa.numero}.`);
      return;
    }

    setGuardandoElectoresMesa(mesa.id);
    setMensaje('');
    try {
      const { data, error: updateError } = await supabase
        .from('elecciones_mesas')
        .update({ electores_habilitados: cantidad })
        .eq('id', mesa.id)
        .select('id,electores_habilitados')
        .maybeSingle();

      if (updateError) {
        if (updateError.code === '42501' || /permission|policy|row-level/i.test(updateError.message)) {
          throw new Error('Supabase bloqueó la actualización por permisos. Revisá la política segura de electores para responsables.');
        }
        throw updateError;
      }
      if (!data) throw new Error('No se actualizó la mesa. Verificá que el establecimiento esté asignado a tu usuario.');

      setMesas((actuales) => actuales.map((item) => item.id === mesa.id
        ? { ...item, electores_habilitados: cantidad }
        : item
      ));
      setElectoresPorMesa((actuales) => ({ ...actuales, [mesa.id]: String(cantidad) }));
      setMesaEditandoElectores(null);
      await cargarPublico(true);
      setMensaje(`Se guardaron ${cantidad.toLocaleString('es-AR')} electores habilitados para la Mesa ${mesa.numero}.`);
    } catch (err) {
      setMensaje(`No se pudo guardar el padrón de la Mesa ${mesa.numero}: ${textoError(err, 'Error de guardado.')}`);
    } finally {
      setGuardandoElectoresMesa(null);
    }
  };

  const [borradorEscrutinioHidratado, setBorradorEscrutinioHidratado] = useState<string | null>(null);

  useEffect(() => {
    if (tipoCarga !== 'escrutinio' || !mesaActiva || !perfil || borradorEscrutinioHidratado !== mesaActiva.id) return;
    const clave = 'olm-escrutinio-borrador:' + perfil.user_id + ':' + mesaActiva.id;
    try { window.localStorage.setItem(clave, JSON.stringify({ votosPorCategoria, blancosPorCategoria, nulosPorCategoria })); } catch { /* almacenamiento local no disponible */ }
  }, [tipoCarga, mesaActiva, perfil, borradorEscrutinioHidratado, votosPorCategoria, blancosPorCategoria, nulosPorCategoria]);

  const abrirCarga = async (mesa: Mesa, tipo: 'participacion' | 'escrutinio') => {
    if (!Number.isInteger(mesa.electores_habilitados) || mesa.electores_habilitados < 1) {
      setMensaje(`Primero informá y guardá los electores habilitados de la Mesa ${mesa.numero}.`);
      return;
    }

    setMesaActiva(mesa);
    setTipoCarga(tipo);
    setBorradorEscrutinioHidratado(null);
    setMensaje('');
    setVotos({});
    setBlancos('0');
    setNulos('0');
    setVotosPorCategoria({ gobernador: {}, senadores: {}, intendente: {}, concejales: {} });
    setBlancosPorCategoria({ gobernador: '0', senadores: '0', intendente: '0', concejales: '0' });
    setNulosPorCategoria({ gobernador: '0', senadores: '0', intendente: '0', concejales: '0' });
    setFranjasGuardadas({});
    setFranjaHora(HORARIOS_PARTICIPACION[0]);
    setFranjaEditando(false);
    setVotantes('');
    setVotantesUltimoRegistro(null);
    setHoraUltimoRegistro('');
    setEscrutinioGuardado(null);
    setFotoActa(null);
    setEscrutinioEditando(false);
    setEscrutinioDeOtraCuenta(false);
    setCargandoFranjas(true);
    let borradorLocal: { votosPorCategoria?: Record<string, Record<string, string>>; blancosPorCategoria?: Record<string, string>; nulosPorCategoria?: Record<string, string> } | null = null;
    if (tipo === 'escrutinio' && perfil?.user_id) {
      try { borradorLocal = JSON.parse(window.localStorage.getItem('olm-escrutinio-borrador:' + perfil.user_id + ':' + mesa.id) || 'null'); } catch { borradorLocal = null; }
    }

    try {
      const { data: reporteParticipacion, error: consultaError } = await supabase
        .from('elecciones_reportes_participacion')
        .select('id,user_id,estado,elecciones_participacion_franjas(id,hora,votantes)')
        .eq('mesa_id', mesa.id)
        .maybeSingle();
      if (consultaError) throw consultaError;

      const filas = Array.isArray(reporteParticipacion?.elecciones_participacion_franjas)
        ? reporteParticipacion.elecciones_participacion_franjas
        : [];
      const guardadas: Record<string, string> = {};
      for (const fila of filas as Array<{ hora: string; votantes: number }>) {
        const hora = String(fila.hora ?? '').slice(0, 5);
        if (HORARIOS_PARTICIPACION.includes(hora)) guardadas[hora] = String(fila.votantes ?? 0);
      }
      setFranjasGuardadas(guardadas);

      const horasGuardadas = HORARIOS_PARTICIPACION.filter((hora) => guardadas[hora] !== undefined);
      const ultimoHorario = horasGuardadas.at(-1) ?? '';
      setHoraUltimoRegistro(ultimoHorario);
      setVotantesUltimoRegistro(ultimoHorario ? Number(guardadas[ultimoHorario]) : null);

      const primeraFranjaPendiente = HORARIOS_PARTICIPACION.find((hora) => guardadas[hora] === undefined);
      const franjaInicial = primeraFranjaPendiente ?? (ultimoHorario || HORARIOS_PARTICIPACION[0]);
      setFranjaHora(franjaInicial);
      setVotantes(guardadas[franjaInicial] ?? '');
      setFranjaEditando(false);

      if (tipo === 'escrutinio') {
        const { data: reporte, error: escrutinioError } = await supabase
          .from('elecciones_reportes_escrutinio')
          .select('id,user_id,estado,votos_blancos,votos_nulos,acta_url,elecciones_escrutinio_partidos(partido_id,votos),elecciones_escrutinio_listas(lista_id,votos),elecciones_escrutinio_categorias(id,categoria,votos_blancos,votos_nulos,elecciones_escrutinio_categoria_votos(partido_id,lista_id,votos))')
          .eq('mesa_id', mesa.id)
          .maybeSingle();
        if (escrutinioError) throw escrutinioError;

        if (reporte) {
          const votosGuardados = Object.fromEntries(
            (reporte.elecciones_escrutinio_partidos ?? []).map((fila: any) => [
              String(fila.partido_id),
              Number(fila.votos ?? 0),
            ])
          );
          const votosListasGuardados = Object.fromEntries((reporte.elecciones_escrutinio_listas ?? []).map((fila: any) => [String(fila.lista_id), Number(fila.votos ?? 0)]));
          const registro: EscrutinioCargaGuardado = {
            id: reporte.id,
            user_id: reporte.user_id,
            estado: reporte.estado,
            acta_url: reporte.acta_url || null,
            votos_partidos: votosGuardados,
            votos_listas: votosListasGuardados,
            votos_blancos: Number(reporte.votos_blancos ?? 0),
            votos_nulos: Number(reporte.votos_nulos ?? 0),
          };
          setEscrutinioGuardado(registro);
          setEscrutinioDeOtraCuenta(reporte.user_id !== perfil?.user_id);
          const categoriasGuardadas = (reporte as any).elecciones_escrutinio_categorias ?? [];
          const mapasVotos: Record<string, Record<string, string>> = { gobernador: {}, senadores: {}, intendente: {}, concejales: {} };
          const mapasBlancos: Record<string, string> = { gobernador: '0', senadores: '0', intendente: '0', concejales: '0' };
          const mapasNulos: Record<string, string> = { gobernador: '0', senadores: '0', intendente: '0', concejales: '0' };
          for (const categoria of categoriasGuardadas) {
            const clave = String(categoria.categoria);
            if (!(clave in mapasVotos)) continue;
            mapasBlancos[clave] = String(categoria.votos_blancos ?? 0);
            mapasNulos[clave] = String(categoria.votos_nulos ?? 0);
            for (const fila of categoria.elecciones_escrutinio_categoria_votos ?? []) {
              const id = String(fila.lista_id || fila.partido_id || '');
              if (id) mapasVotos[clave][id] = String(fila.votos ?? 0);
            }
          }
          if (categoriasGuardadas.length) {
            setVotosPorCategoria(mapasVotos);
            setBlancosPorCategoria(mapasBlancos);
            setNulosPorCategoria(mapasNulos);
          } else {
            // Compatibilidad de lectura con reportes históricos de una sola categoría.
            const legacy = Object.fromEntries(Object.entries(Object.keys(votosListasGuardados).length ? votosListasGuardados : votosGuardados).map(([id, cantidad]) => [id, String(cantidad)]));
            setVotosPorCategoria({ gobernador: legacy, senadores: { ...legacy }, intendente: { ...legacy }, concejales: { ...legacy } });
            setBlancosPorCategoria({ gobernador: String(registro.votos_blancos), senadores: String(registro.votos_blancos), intendente: String(registro.votos_blancos), concejales: String(registro.votos_blancos) });
            setNulosPorCategoria({ gobernador: String(registro.votos_nulos), senadores: String(registro.votos_nulos), intendente: String(registro.votos_nulos), concejales: String(registro.votos_nulos) });
          }
          setVotos(Object.fromEntries(Object.entries(Object.keys(votosListasGuardados).length ? votosListasGuardados : votosGuardados).map(([id, cantidad]) => [id, String(cantidad)])));
          setBlancos(String(registro.votos_blancos));
          setNulos(String(registro.votos_nulos));
        } else {
          setEscrutinioEditando(true);
        }
      }
    } catch (err) {
      setMensaje(err instanceof Error
        ? `No se pudieron recuperar los datos guardados: ${err.message}`
        : 'No se pudieron recuperar los datos guardados.');
    } finally {
      if (tipo === 'escrutinio') {
        if (borradorLocal) {
          if (borradorLocal.votosPorCategoria) setVotosPorCategoria(borradorLocal.votosPorCategoria);
          if (borradorLocal.blancosPorCategoria) setBlancosPorCategoria(borradorLocal.blancosPorCategoria);
          if (borradorLocal.nulosPorCategoria) setNulosPorCategoria(borradorLocal.nulosPorCategoria);
        }
        setBorradorEscrutinioHidratado(mesa.id);
      }
      setCargandoFranjas(false);
    }
  };

  const seleccionarFranja = (hora: string) => {
    const guardado = franjasGuardadas[hora] !== undefined;
    const primeraFranjaPendiente = HORARIOS_PARTICIPACION.find((item) => franjasGuardadas[item] === undefined);
    if (!guardado && hora !== primeraFranjaPendiente) return;

    setFranjaHora(hora);
    // Seleccionar una franja guardada muestra primero su resumen gris.
    // La edición se habilita únicamente al pulsar el botón "Editar" del resumen.
    setFranjaEditando(false);
    setVotantes(guardado ? franjasGuardadas[hora] : '');
    setMensaje('');
  };

  const enviarParticipacion = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!mesaActiva || !perfil) return;

    const cantidad = Number(votantes);
    const electoresHabilitados = Number(mesaActiva.electores_habilitados || 0);
    if (!votantes.trim() || !Number.isSafeInteger(cantidad) || cantidad < 0 || cantidad > electoresHabilitados) {
      setMensaje(`La cantidad debe ser un número entero entre 0 y ${electoresHabilitados} electores.`);
      return;
    }

    const indiceHora = HORARIOS_PARTICIPACION.indexOf(franjaHora);
    if (indiceHora < 0) {
      setMensaje('Seleccioná un horario válido entre las 08:00 y las 18:00.');
      return;
    }
    const horaPrevia = indiceHora > 0 ? HORARIOS_PARTICIPACION[indiceHora - 1] : '';
    const horaSiguiente = indiceHora < HORARIOS_PARTICIPACION.length - 1 ? HORARIOS_PARTICIPACION[indiceHora + 1] : '';
    const acumuladoPrevio = horaPrevia && franjasGuardadas[horaPrevia] !== undefined ? Number(franjasGuardadas[horaPrevia]) : null;
    const acumuladoSiguiente = horaSiguiente && franjasGuardadas[horaSiguiente] !== undefined ? Number(franjasGuardadas[horaSiguiente]) : null;

    if (acumuladoPrevio !== null && cantidad < acumuladoPrevio) {
      setMensaje(`El acumulado de las ${franjaHora} no puede ser menor al de las ${horaPrevia} (${acumuladoPrevio} votantes).`);
      return;
    }
    if (acumuladoSiguiente !== null && cantidad > acumuladoSiguiente) {
      setMensaje(`El acumulado de las ${franjaHora} no puede superar al de las ${horaSiguiente} (${acumuladoSiguiente} votantes).`);
      return;
    }
    if (!franjaEditando && indiceHora > 0 && acumuladoPrevio === null) {
      setMensaje(`Primero guardá la franja anterior de las ${horaPrevia}.`);
      return;
    }

    setCargando(true);
    setMensaje('');
    try {
      const { data, error } = await supabase.rpc('guardar_participacion_franja_responsable', {
        p_mesa_id: mesaActiva.id,
        p_hora: `${franjaHora}:00`,
        p_votantes: cantidad,
      });
      if (error) throw error;
      const resultado = data as unknown as {
        success: boolean;
        estado_reporte?: string;
        porcentaje?: number;
        mensaje?: string;
      };
      if (!resultado?.success) throw new Error('Supabase no confirmó el guardado de la participación.');

      const estabaEditando = franjaEditando;
      const franjaGuardada = franjaHora;
      const guardadasActualizadas = { ...franjasGuardadas, [franjaGuardada]: String(cantidad) };
      setFranjasGuardadas(guardadasActualizadas);
      setFranjaEditando(false);

      const primeraPendiente = HORARIOS_PARTICIPACION.find((hora) => guardadasActualizadas[hora] === undefined);
      if (estabaEditando) {
        // Tras corregir una franja, conservarla seleccionada y mostrarla en gris.
        setFranjaHora(franjaGuardada);
        setVotantes(String(cantidad));
      } else if (primeraPendiente) {
        // Una franja nueva completada habilita la siguiente, sin saltar horarios.
        setFranjaHora(primeraPendiente);
        setVotantes('');
      } else {
        setFranjaHora(franjaGuardada);
        setVotantes(String(cantidad));
      }

      const ultimaHoraActual = HORARIOS_PARTICIPACION.filter((hora) => guardadasActualizadas[hora] !== undefined).at(-1) ?? '';
      setHoraUltimoRegistro(ultimaHoraActual);
      setVotantesUltimoRegistro(ultimaHoraActual ? Number(guardadasActualizadas[ultimaHoraActual]) : null);
      setMensaje(resultado.mensaje || `Se guardó el acumulado de las ${franjaHora}.`);
      await cargarPublico(true);
    } catch (err) {
      setMensaje(`No se pudo guardar la participación: ${textoError(err, 'Error de guardado.')}`);
    } finally {
      setCargando(false);
    }
  };

  const enviarEscrutinio = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!mesaActiva || !perfil) return;
    if (votantesUltimoRegistro === null) { setMensaje('Primero cargá al menos una franja de participación para esta mesa.'); return; }
    if (escrutinioDeOtraCuenta) { setMensaje('Este escrutinio pertenece a otra cuenta. Pedile al Administrador General que revise la asignación.'); return; }
    if (fotoActa && (!['image/jpeg','image/png','image/webp'].includes(fotoActa.type) || fotoActa.size > 10 * 1024 * 1024)) { setMensaje('La foto debe ser JPG, PNG o WEBP y no superar los 10 MB.'); return; }

    const usandoListas = modalidadElectoral === 'paso';
    const listasActivas = listasElectorales.filter((lista) => lista.activo);
    const categorias = (['gobernador','senadores','intendente','concejales'] as const).map((categoria) => {
      const votosCategoria = votosPorCategoria[categoria] || {};
      const filas = usandoListas
        ? listasActivas.map((lista) => ({ lista_id: lista.id, partido_id: lista.partido_id, votos: Number(votosCategoria[lista.id] ?? '') }))
        : partidos.map((partido) => ({ partido_id: partido.id, votos: Number(votosCategoria[partido.id] ?? '') }));
      const cantidadBlancos = Number(blancosPorCategoria[categoria] || 0);
      const cantidadNulos = Number(nulosPorCategoria[categoria] || 0);
      const suma = filas.reduce((total, fila) => total + fila.votos, 0) + cantidadBlancos + cantidadNulos;
      return { categoria, modo: usandoListas ? 'listas' : 'partidos', votos: filas, votos_blancos: cantidadBlancos, votos_nulos: cantidadNulos, suma };
    });
    for (const item of categorias) {
      if (!item.votos.length || item.votos.some((fila) => !Number.isSafeInteger(fila.votos) || fila.votos < 0)) {
        setMensaje(`Completá con números enteros iguales o mayores que cero todos los votos de ${item.categoria}.`); return;
      }
      if (!Number.isSafeInteger(item.votos_blancos) || item.votos_blancos < 0 || !Number.isSafeInteger(item.votos_nulos) || item.votos_nulos < 0) {
        setMensaje(`Los votos blancos y nulos de ${item.categoria} deben ser números enteros no negativos.`); return;
      }
      if (item.suma > votantesUltimoRegistro) {
        setMensaje(`La categoría ${item.categoria} suma ${item.suma} votos y supera los ${votantesUltimoRegistro} votantes registrados.`); return;
      }
    }

    setCargando(true); setMensaje('');
    try {
      const payload = categorias.map(({ categoria, modo, votos, votos_blancos, votos_nulos }) => ({ categoria, modo, votos, votos_blancos, votos_nulos }));
      const { data, error } = await supabase.rpc('guardar_escrutinio_multicategoria_responsable', { p_mesa_id: mesaActiva.id, p_categorias: payload });
      if (error) throw error;
      const resultado = data as unknown as { success: boolean; reporte_id: string; estado: string; mensaje?: string };
      if (!resultado?.success || !resultado.reporte_id) throw new Error('Supabase no confirmó el guardado de las tres categorías.');
      if (fotoActa) {
        const extension = fotoActa.type === 'image/png' ? 'png' : fotoActa.type === 'image/webp' ? 'webp' : 'jpg';
        const rutaActa = `${perfil.user_id}/${mesaActiva.id}/${resultado.reporte_id}-${Date.now()}.${extension}`;
        const { error: uploadError } = await supabase.storage.from('elecciones-actas').upload(rutaActa, fotoActa, { contentType: fotoActa.type, upsert: true });
        if (uploadError) throw new Error(`Se guardaron los votos, pero no se pudo subir la foto del acta: ${uploadError.message}`);
        const { data: actaActualizada, error: actaError } = await supabase.from('elecciones_reportes_escrutinio')
          .update({ acta_url: rutaActa, actualizado_en: new Date().toISOString() }).eq('id', resultado.reporte_id).eq('estado','pendiente').select('id,acta_url').maybeSingle();
        if (actaError || !actaActualizada?.acta_url) throw new Error(`Los votos quedaron guardados, pero no se pudo vincular la foto: ${actaError?.message || 'sin confirmación de Supabase'}`);
      }
      const primera = categorias[0];
      const votosPartidos = usandoListas
        ? Object.fromEntries(partidos.map((p) => [p.id, primera.votos.filter((fila: any) => fila.partido_id === p.id).reduce((sum: number, fila: any) => sum + fila.votos, 0)]))
        : Object.fromEntries(primera.votos.map((fila: any) => [fila.partido_id, fila.votos]));
      setEscrutinioGuardado({ id: resultado.reporte_id, user_id: perfil.user_id, estado: resultado.estado || 'pendiente', votos_partidos: votosPartidos, votos_listas: usandoListas ? Object.fromEntries(primera.votos.map((fila: any) => [fila.lista_id, fila.votos])) : undefined, votos_blancos: primera.votos_blancos, votos_nulos: primera.votos_nulos });
      setFotoActa(null); setEscrutinioEditando(false);
      try { window.localStorage.removeItem('olm-escrutinio-borrador:' + perfil.user_id + ':' + mesaActiva.id); } catch { /* almacenamiento local no disponible */ }
      setMensaje(resultado.mensaje || 'Los resultados de Gobernador, Senadores, Intendente y Concejales quedaron guardados y enviados a revisión.');
      await cargarPublico(true);
    } catch (err) {
      setMensaje(`No se pudo guardar el escrutinio: ${textoError(err, 'Error de guardado.')}`);
    } finally { setCargando(false); }
  };
  const participacionPublicaPorMesa = useMemo(() => {
    const mapa = new Map<string, ParticipacionPublicaMesa>();
    for (const reporte of reportesParticipacionPublicos) {
      const filas = [...(reporte.elecciones_participacion_franjas ?? [])]
        .sort((a: any, b: any) => String(b.hora).localeCompare(String(a.hora)));
      const ultima = filas[0];
      if (!ultima || !reporte.mesa_id) continue;
      mapa.set(String(reporte.mesa_id), {
        mesa_id: String(reporte.mesa_id),
        votantes: Number(ultima.votantes || 0),
        hora: String(ultima.hora || ''),
      });
    }
    return mapa;
  }, [reportesParticipacionPublicos]);

  const escrutinioPublicoPorMesa = useMemo(() => {
    const mapa = new Map<string, EscrutinioPublicoMesa>();
    for (const reporte of reportesEscrutinioPublicos) {
      if (!reporte.mesa_id) continue;
      const categoria = (reporte.elecciones_escrutinio_categorias ?? []).find((item: any) => item.categoria === categoriaPublica);
      if (!categoria) continue;
      const partidosAcumulados = new Map<string, ResultadoPartidoPublico>();
      for (const fila of categoria.elecciones_escrutinio_categoria_votos ?? []) {
        const partidoRelacionado = Array.isArray(fila.elecciones_partidos) ? fila.elecciones_partidos[0] : fila.elecciones_partidos;
        const listaRelacionada = Array.isArray(fila.elecciones_listas) ? fila.elecciones_listas[0] : fila.elecciones_listas;
        const listaIdFila = String(fila.lista_id || listaRelacionada?.id || '');
        const listaCatalogo = listaIdFila ? listasCatalogoPublico.find(item => String(item.id) === listaIdFila) : undefined;
        const lista = listaRelacionada || listaCatalogo;
        const partidoId = String(fila.partido_id || lista?.partido_id || partidoRelacionado?.id || '');
        if (!partidoId) continue;
        const partidoCatalogo = partidosCatalogoPublico.find(item => String(item.id) === partidoId);
        const partido = partidoRelacionado || partidoCatalogo;
        const nombre = String(partido?.nombre || 'Partido sin identificar');
        const color = String(partido?.color || '#168eae');
        const campoCandidato = categoriaPublica === 'gobernador' ? 'candidato_gobernador' : categoriaPublica === 'senadores' ? 'candidato_senador' : categoriaPublica === 'intendente' ? 'candidato_intendente' : 'candidato_concejal';
        const votosFila = Number(fila.votos || 0);
        let actual = partidosAcumulados.get(partidoId);
        if (!actual) {
          actual = { partido_id: partidoId, nombre, color, candidato: String(partido?.[campoCandidato] || '').trim(), votos: 0, listas: [] };
          partidosAcumulados.set(partidoId, actual);
        }
        actual.votos += votosFila;
        if (lista) {
          const listaId = String(fila.lista_id || lista.id);
          const listasActuales = actual.listas || (actual.listas = []);
          const listaActual = listasActuales.find(item => item.lista_id === listaId);
          if (listaActual) listaActual.votos += votosFila;
          else listasActuales.push({
            lista_id: listaId,
            nombre: String(lista.nombre || 'Lista sin nombre'),
            sigla: String(lista.sigla || ''),
            candidato: String(lista[campoCandidato] || '').trim(),
            color: String(lista.color || color),
            votos: votosFila,
          });
        }
      }
      mapa.set(String(reporte.mesa_id), {
        mesa_id: String(reporte.mesa_id),
        votos_blancos: Number(categoria.votos_blancos || 0),
        votos_nulos: Number(categoria.votos_nulos || 0),
        partidos: Array.from(partidosAcumulados.values()).sort((a, b) => b.votos - a.votos),
      });
    }
    return mapa;
  }, [reportesEscrutinioPublicos, categoriaPublica, partidosCatalogoPublico, listasCatalogoPublico]);

  const sumarPartidos = (mesasParaSumar: Mesa[]) => {
    const acumulados = new Map<string, ResultadoPartidoPublico>();
    for (const mesa of mesasParaSumar) {
      const resultado = escrutinioPublicoPorMesa.get(mesa.id);
      for (const partido of resultado?.partidos ?? []) {
        let actual = acumulados.get(partido.partido_id);
        if (!actual) {
          actual = { ...partido, listas: (partido.listas || []).map(lista => ({ ...lista })) };
          acumulados.set(partido.partido_id, actual);
          continue;
        }
        actual.votos += partido.votos;
        if (!actual.candidato && partido.candidato) actual.candidato = partido.candidato;
        for (const lista of partido.listas || []) {
          const listaActual = (actual.listas || (actual.listas = [])).find(item => item.lista_id === lista.lista_id);
          if (listaActual) listaActual.votos += lista.votos;
          else (actual.listas || (actual.listas = [])).push({ ...lista });
        }
      }
    }
    return Array.from(acumulados.values()).sort((a, b) => b.votos - a.votos);
  };

  const colegiosDelCircuito = useMemo(
    () => colegiosPublicos.filter((colegio) => normalizarCodigoCircuito(String(colegio.circuito || '')) === circuitoSeleccionado),
    [colegiosPublicos, circuitoSeleccionado],
  );
  const idsColegiosCircuito = useMemo(() => new Set(colegiosDelCircuito.map((colegio) => colegio.id)), [colegiosDelCircuito]);
  const mesasDelCircuito = useMemo(
    () => mesasPublicas.filter((mesa) => idsColegiosCircuito.has(mesa.colegio_id)),
    [mesasPublicas, idsColegiosCircuito],
  );
  const mesasCircuitoConParticipacion = mesasDelCircuito.filter((mesa) => participacionPublicaPorMesa.has(mesa.id)).length;
  const votantesCircuito = mesasDelCircuito.reduce((total, mesa) => total + (participacionPublicaPorMesa.get(mesa.id)?.votantes || 0), 0);
  const habilitadosCircuito = mesasDelCircuito.reduce((total, mesa) => total + Number(mesa.electores_habilitados || 0), 0);
  const porcentajeCircuitoSeleccionado = habilitadosCircuito > 0 ? Math.min(100, votantesCircuito / habilitadosCircuito * 100) : 0;

  // Indicadores territoriales del circuito seleccionado en la vista de resultados.
  const colegiosCircuitoResultados = useMemo(
    () => colegiosPublicos.filter((colegio) => normalizarCodigoCircuito(String(colegio.circuito || '')) === circuitoResultadoSeleccionado),
    [colegiosPublicos, circuitoResultadoSeleccionado],
  );
  const idsColegiosCircuitoResultados = useMemo(
    () => new Set(colegiosCircuitoResultados.map((colegio) => colegio.id)),
    [colegiosCircuitoResultados],
  );
  const mesasCircuitoResultados = useMemo(
    () => mesasPublicas.filter((mesa) => idsColegiosCircuitoResultados.has(mesa.colegio_id)).sort((a, b) => a.numero - b.numero),
    [mesasPublicas, idsColegiosCircuitoResultados],
  );
  const partidosCircuitoResultados = sumarPartidos(mesasCircuitoResultados);
  const totalVotosPartidosCircuito = partidosCircuitoResultados.reduce((total, partido) => total + partido.votos, 0);
  const mesasCircuitoConParticipacionResultado = mesasCircuitoResultados.filter((mesa) => participacionPublicaPorMesa.has(mesa.id)).length;
  const votantesCircuitoResultado = mesasCircuitoResultados.reduce((total, mesa) => total + (participacionPublicaPorMesa.get(mesa.id)?.votantes || 0), 0);
  const habilitadosCircuitoResultado = mesasCircuitoResultados.reduce((total, mesa) => total + Number(mesa.electores_habilitados || 0), 0);
  const porcentajeParticipacionCircuitoResultado = habilitadosCircuitoResultado > 0
    ? Math.min(100, votantesCircuitoResultado / habilitadosCircuitoResultado * 100)
    : 0;
  const mesasCircuitoConEscrutinio = mesasCircuitoResultados.filter((mesa) => escrutinioPublicoPorMesa.has(mesa.id)).length;
  const votosBlancosCircuito = mesasCircuitoResultados.reduce((total, mesa) => total + (escrutinioPublicoPorMesa.get(mesa.id)?.votos_blancos || 0), 0);
  const votosNulosCircuito = mesasCircuitoResultados.reduce((total, mesa) => total + (escrutinioPublicoPorMesa.get(mesa.id)?.votos_nulos || 0), 0);
  const totalVotosEscrutadosCircuito = totalVotosPartidosCircuito + votosBlancosCircuito + votosNulosCircuito;
  const resultadosVotosCircuito = [
    ...partidosCircuitoResultados.map((partido) => ({
      key: partido.partido_id,
      nombre: partido.nombre,
      color: partido.color,
      candidato: partido.candidato,
      listas: partido.listas || [],
      votos: partido.votos,
    })),
    { key: 'votos-blancos', nombre: 'Votos en blanco', color: '#64748b', votos: votosBlancosCircuito },
    { key: 'votos-nulos', nombre: 'Votos nulos', color: '#8b5cf6', votos: votosNulosCircuito },
  ].filter((item) => item.votos > 0);

  const seleccionarCircuito = (codigo: string) => {
    const normalizado = normalizarCodigoCircuito(codigo);
    setCircuitoSeleccionado(normalizado);
    setCircuitoResultadoSeleccionado(normalizado);
  };

  const seleccionarColegioPublico = (colegio: Colegio) => {
    const identificadorPoligono = String(
      colegio.identificador_kml || colegio.nombre_normalizado || colegio.nombre
    ).trim();
    setColegioSeleccionadoPublico(colegio.id);
    setColegioPoligonoSeleccionado(identificadorPoligono);
    setBusquedaColegio(colegio.nombre);
    setMostrarResultadosBusquedaColegio(false);
  };

  const seleccionarPoligonoColegio = (nombrePoligono: string) => {
    setColegioPoligonoSeleccionado(nombrePoligono);
    const nombreNormalizado = normalizarNombreColegio(nombrePoligono);
    const coincidencia = colegiosPublicos.find((colegio) => {
      const nombreKmlEstable = String(colegio.identificador_kml || colegio.nombre_normalizado || '').trim();
      return nombreKmlEstable === nombreNormalizado || normalizarNombreColegio(colegio.nombre) === nombreNormalizado;
    });
    setColegioSeleccionadoPublico(coincidencia?.id || '');
    setBusquedaColegio(coincidencia?.nombre || nombrePoligono);
    setMostrarResultadosBusquedaColegio(false);
  };

  const colegiosFiltradosPorBusqueda = useMemo(() => {
    const consulta = normalizarNombreColegio(busquedaColegio);
    if (!consulta) return [];
    return colegiosPublicos
      .filter((colegio) => {
        const nombre = normalizarNombreColegio(colegio.nombre);
        const circuito = normalizarNombreColegio(String(colegio.circuito || ''));
        return nombre.includes(consulta) || circuito.includes(consulta);
      })
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
      .slice(0, 8);
  }, [colegiosPublicos, busquedaColegio]);

  const colegioPublicoActivo = colegiosPublicos.find((colegio) => colegio.id === colegioSeleccionadoPublico) || null;
  const colegiosKmlTerritoriales = useMemo(() => {
    if (!colegiosKml || !circuitoMapaFiltro) return colegiosKml;
    const nombresDelCircuito = new Set(
      colegiosPublicos
        .filter((colegio) => normalizarCodigoCircuito(String(colegio.circuito || '')) === circuitoMapaFiltro)
        .flatMap((colegio) => [
          normalizarNombreColegio(colegio.nombre),
          normalizarNombreColegio(String(colegio.identificador_kml || colegio.nombre_normalizado || '')),
        ])
        .filter(Boolean),
    );
    return {
      ...colegiosKml,
      features: colegiosKml.features.filter((feature) =>
        nombresDelCircuito.has(normalizarNombreColegio(String((feature.properties as any)?.nombre || ''))),
      ),
    };
  }, [colegiosKml, colegiosPublicos, circuitoMapaFiltro]);
  const colegiosDelFiltroTerritorial = useMemo(
    () => colegiosPublicos
      .filter((colegio) => !circuitoMapaFiltro || normalizarCodigoCircuito(String(colegio.circuito || '')) === circuitoMapaFiltro)
      .slice()
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    [colegiosPublicos, circuitoMapaFiltro],
  );
  const mesasDelColegio = useMemo(
    () => mesasPublicas.filter((mesa) => mesa.colegio_id === colegioSeleccionadoPublico).sort((a, b) => a.numero - b.numero),
    [mesasPublicas, colegioSeleccionadoPublico],
  );
  const mesasColegioConParticipacion = mesasDelColegio.filter((mesa) => participacionPublicaPorMesa.has(mesa.id)).length;
  const mesasColegioConEscrutinio = mesasDelColegio.filter(
    (mesa) => escrutinioPublicoPorMesa.has(mesa.id)
  ).length;
  
  const porcentajeMesasEscrutadasColegio = mesasDelColegio.length
    ? (mesasColegioConEscrutinio / mesasDelColegio.length) * 100
    : 0;
  const votantesColegio = mesasDelColegio.reduce((total, mesa) => total + (participacionPublicaPorMesa.get(mesa.id)?.votantes || 0), 0);
  const habilitadosColegio = mesasDelColegio.reduce((total, mesa) => total + Number(mesa.electores_habilitados || 0), 0);
  const porcentajeColegio = habilitadosColegio > 0 ? Math.min(100, votantesColegio / habilitadosColegio * 100) : 0;
  const partidosColegio = sumarPartidos(mesasDelColegio);
  const totalVotosColegio = partidosColegio.reduce((total, partido) => total + partido.votos, 0);
  const votosBlancosColegio = mesasDelColegio.reduce(
    (total, mesa) => total + (escrutinioPublicoPorMesa.get(mesa.id)?.votos_blancos || 0),
    0,
  );
  const votosNulosColegio = mesasDelColegio.reduce(
    (total, mesa) => total + (escrutinioPublicoPorMesa.get(mesa.id)?.votos_nulos || 0),
    0,
  );
  const totalVotosEscrutadosColegio =
    totalVotosColegio + votosBlancosColegio + votosNulosColegio;

  // Ganador y porcentaje por establecimiento para colorear cada polígono KML.
  // El denominador incluye votos partidarios, blancos y nulos, igual que la
  // distribución que ve el usuario en el panel del colegio.
  const resultadosPorColegio = useMemo(() => {
    const resultados: Record<string, ResultadoGanadorColegio> = {};

    for (const colegio of colegiosPublicos) {
      const mesasColegio = mesasPublicas.filter((mesa) => mesa.colegio_id === colegio.id);
      const acumulados = new Map<string, { partido_id: string; partido: string; color: string; votos: number }>();
      let blancos = 0;
      let nulos = 0;

      for (const mesa of mesasColegio) {
        const escrutinio = escrutinioPublicoPorMesa.get(mesa.id);
        if (!escrutinio) continue;
        blancos += escrutinio.votos_blancos;
        nulos += escrutinio.votos_nulos;

        for (const fila of escrutinio.partidos) {
          const actual = acumulados.get(fila.partido_id);
          if (actual) actual.votos += fila.votos;
          else acumulados.set(fila.partido_id, {
            partido_id: fila.partido_id,
            partido: fila.nombre,
            color: fila.color,
            votos: fila.votos,
          });
        }
      }

      const lista = Array.from(acumulados.values()).sort((a, b) => b.votos - a.votos);
      const ganador = lista[0];
      const votosPartidarios = lista.reduce((total, item) => total + item.votos, 0);
      const totalEscrutado = votosPartidarios + blancos + nulos;
      if (!ganador || totalEscrutado <= 0 || ganador.votos <= 0) continue;

      const resultado: ResultadoGanadorColegio = {
        ...ganador,
        porcentaje: (ganador.votos / totalEscrutado) * 100,
        total_escrutado: totalEscrutado,
      };

      const identificadores = [
        colegio.identificador_kml,
        colegio.nombre_normalizado,
        colegio.nombre,
      ];
      for (const identificador of identificadores) {
        const llave = normalizarNombreColegio(String(identificador || ''));
        if (llave) resultados[llave] = resultado;
      }
    }

    return resultados;
  }, [colegiosPublicos, mesasPublicas, escrutinioPublicoPorMesa]);

  const mesasActivasMunicipio = mesasPublicas;
  const votantesMunicipio = mesasActivasMunicipio.reduce((total, mesa) => total + (participacionPublicaPorMesa.get(mesa.id)?.votantes || 0), 0);
  const habilitadosMunicipio = mesasActivasMunicipio.reduce((total, mesa) => total + Number(mesa.electores_habilitados || 0), 0);
  const porcentajeMunicipio = habilitadosMunicipio > 0 ? Math.min(100, votantesMunicipio / habilitadosMunicipio * 100) : 0;
  const mesasMunicipioConParticipacion = mesasActivasMunicipio.filter((mesa) => participacionPublicaPorMesa.has(mesa.id)).length;
  const circuitosActivosMunicipio = new Set(
    colegiosPublicos.map((colegio) => String(colegio.circuito || '').trim()).filter(Boolean)
  ).size;
  const partidosMunicipio = sumarPartidos(mesasActivasMunicipio);
  const colorGanadorEscrutinio = partidosMunicipio[0]?.color || '#d8eaf2';
  const resultadosCircuitosDashboard = useMemo(() => {
    const porCircuito: Record<string, DatoCircuito> = {};
    for (const codigoOriginal of CIRCUITOS_ELECTORALES) {
      const codigo = normalizarCodigoCircuito(codigoOriginal);
      const colegiosCircuito = colegiosPublicos.filter(c => normalizarCodigoCircuito(String(c.circuito || '')) === codigo);
      const ids = new Set(colegiosCircuito.map(c => c.id));
      const mesas = mesasPublicas.filter(m => ids.has(m.colegio_id));
      const votosPartidos = sumarPartidos(mesas);
      const blancos = mesas.reduce((n,m)=>n+(escrutinioPublicoPorMesa.get(m.id)?.votos_blancos||0),0);
      const nulos = mesas.reduce((n,m)=>n+(escrutinioPublicoPorMesa.get(m.id)?.votos_nulos||0),0);
      const total = votosPartidos.reduce((n,p)=>n+p.votos,0)+blancos+nulos;
      const ganador = votosPartidos[0];
      if (total > 0 && ganador) porCircuito[codigo] = {
        circuito: codigo, partido: ganador.nombre, color: ganador.color,
        votos: ganador.votos, porcentaje: ganador.votos / total * 100,
      };
    }
    return porCircuito;
  }, [colegiosPublicos, mesasPublicas, escrutinioPublicoPorMesa, reportesEscrutinioPublicos, categoriaPublica]);
  const totalVotosMunicipio = partidosMunicipio.reduce((total, partido) => total + partido.votos, 0);
  const votosBlancosMunicipio = mesasActivasMunicipio.reduce(
    (total, mesa) => total + (escrutinioPublicoPorMesa.get(mesa.id)?.votos_blancos || 0), 0,
  );
  const votosNulosMunicipio = mesasActivasMunicipio.reduce(
    (total, mesa) => total + (escrutinioPublicoPorMesa.get(mesa.id)?.votos_nulos || 0), 0,
  );
  const totalVotosEscrutadosMunicipio = totalVotosMunicipio + votosBlancosMunicipio + votosNulosMunicipio;

  // La renovación de Concejales es municipal: no depende del último nivel territorial
  // visitado en el mapa de Gobernador, Senadores o Intendente.
  const mesasAmbitoConcejales = mesasPublicas;
  const resultadoBancasConcejalesPublicas = useMemo(() => {
    const acumulados = sumarPartidos(mesasAmbitoConcejales).filter(p => p.votos > 0);
    const agregados = new Map<string, { clave: string; nombre: string; color: string; votos: number }>();
    for (const partido of acumulados) {
      const catalogo = partidos.find(p => p.id === partido.partido_id);
      const nombreNormalizado = normalizarNombreColegio(partido.nombre);
      const siglaNormalizada = normalizarNombreColegio(catalogo?.sigla || '');
      const base = COMPOSICION_INICIAL_CONCEJALES.find(f => f.aliases.some(alias => alias === nombreNormalizado) || f.aliases.some(alias => alias === siglaNormalizada));
      const clave = base?.clave || partido.partido_id;
      const existente = agregados.get(clave);
      if (existente) {
        existente.votos += partido.votos;
        if (!existente.color || existente.color === '#64748b') existente.color = catalogo?.color || partido.color || base?.color || '#64748b';
      } else {
        agregados.set(clave, {
          clave,
          nombre: base?.nombre || partido.nombre,
          color: catalogo?.color || partido.color || base?.color || '#64748b',
          votos: partido.votos,
        });
      }
    }
    const candidatos = Array.from(agregados.values());
    const filas: ResultadoComparativo[] = candidatos.map(p => ({
      id: p.clave, anio: 2027, circuito: 'TOTAL', categoria: 'concejales',
      espacio_clave: p.clave, partido_nombre: p.nombre, partido_color: p.color,
      votos: p.votos, porcentaje: 0, fuente: null, verificado: true, tipo_eleccion: 'general',
    }));
    return { candidatos, ganadas: calcularBancasDHondt(filas, 12) };
  }, [mesasAmbitoConcejales, escrutinioPublicoPorMesa, partidos]);
  const totalVotosConcejalesAmbito = resultadoBancasConcejalesPublicas.candidatos.reduce((n, p) => n + p.votos, 0);
  const tieneDatosEscrutinioConcejales = totalVotosConcejalesAmbito > 0;
  const bancasGanadasConcejalesPorClave = new Map(resultadoBancasConcejalesPublicas.ganadas.map(p => [p.clave, p.bancas]));
  const resumenBancasConcejales = [
    ...COMPOSICION_INICIAL_CONCEJALES.map(base => {
      const gana = tieneDatosEscrutinioConcejales ? (bancasGanadasConcejalesPorClave.get(base.clave) || 0) : null;
      return { id: base.clave, nombre: base.nombre, color: base.color, actuales: base.actuales, enJuego: base.enJuego, conserva: base.conserva, gana, total: tieneDatosEscrutinioConcejales ? base.conserva + (gana || 0) : null };
    }),
    ...resultadoBancasConcejalesPublicas.candidatos
      .filter(p => !COMPOSICION_INICIAL_CONCEJALES.some(base => base.clave === p.clave))
      .map(p => {
        const gana = tieneDatosEscrutinioConcejales ? (bancasGanadasConcejalesPorClave.get(p.clave) || 0) : null;
        return { id: p.clave, nombre: p.nombre, color: p.color, actuales: 0, enJuego: 0, conserva: 0, gana, total: tieneDatosEscrutinioConcejales ? (gana || 0) : null };
      }),
  ];
  // Sin resultados: se muestran las 24 bancas actualmente ocupadas.
  // Las 12 en renovación conservan temporalmente el color de su fuerza titular,
  // con un borde discontinuo; al ingresar votos, esas 12 se reasignan por D'Hondt.
  const asientosConcejales: Array<{ color: string; enJuego: boolean; etiqueta: string }> = tieneDatosEscrutinioConcejales
    ? [
        ...COMPOSICION_INICIAL_CONCEJALES.flatMap(base => Array.from({ length: base.conserva }, (_, i) => ({ color: base.color, enJuego: false, etiqueta: `${base.nombre} · banca que permanece ${i + 1}` }))),
        ...resultadoBancasConcejalesPublicas.ganadas.flatMap(fuerza => Array.from({ length: fuerza.bancas }, (_, i) => ({ color: COMPOSICION_INICIAL_CONCEJALES.find(base => base.clave === fuerza.clave)?.color || fuerza.color, enJuego: false, etiqueta: `${fuerza.nombre} · banca obtenida ${i + 1}` }))),
      ].slice(0, 24)
    : COMPOSICION_INICIAL_CONCEJALES.flatMap(base => [
        ...Array.from({ length: base.conserva }, (_, i) => ({ color: base.color, enJuego: false, etiqueta: `${base.nombre} · banca que permanece ${i + 1}` })),
        ...Array.from({ length: base.enJuego }, (_, i) => ({ color: base.color, enJuego: true, etiqueta: `${base.nombre} · banca en renovación ${i + 1}` })),
      ]).slice(0, 24);
  const mesasConEscrutinioConcejales = mesasAmbitoConcejales.filter(m => escrutinioPublicoPorMesa.has(m.id)).length;
  const muestraHemicicloConcejales = panelPublico === 'escrutinio' && categoriaPublica === 'concejales' && vistaConcejales === 'composicion';
  const muestraSelectorVistaConcejales = panelPublico === 'escrutinio' && categoriaPublica === 'concejales';


  // Referencia histórica 2025: solo Generales y categoría concejales.
  // Los circuitos se toman de la tabla histórica; el total municipal usa la
  // transcripción definitiva que ya utiliza la sección Comparativas.
  const historicos2025 = useMemo(() => {
    const base = [
      ...resultadosHistoricos.filter((x) => x.anio === 2025 && x.tipo_eleccion === 'general' && x.categoria === 'concejales'),
      ...RESULTADOS_2025_CIRCUITOS,
      ...RESULTADOS_2025_CONCEJALES,
    ];
    const unicos = new Map<string, ResultadoComparativo>();
    for (const fila of base) {
      const clave = `${fila.circuito}|${fila.espacio_clave}`;
      if (!unicos.has(clave) || fila.circuito === 'TOTAL') unicos.set(clave, fila);
    }
    return Array.from(unicos.values());
  }, [resultadosHistoricos]);

  const resultadosCircuitos2025 = useMemo(() => {
    const porCircuito: Record<string, DatoCircuito> = {};
    const grupos = new Map<string, ResultadoComparativo[]>();
    for (const fila of historicos2025.filter((item) => item.circuito !== 'TOTAL')) {
      const codigo = String(fila.circuito).replace(/^0+/, '');
      const grupo = grupos.get(codigo) || [];
      grupo.push(fila);
      grupos.set(codigo, grupo);
    }
    for (const [codigo, grupo] of grupos) {
      const ganador = [...grupo].sort((a, b) => Number(b.votos) - Number(a.votos))[0];
      if (ganador) porCircuito[codigo] = {
        circuito: codigo, partido: ganador.partido_nombre, color: ganador.partido_color,
        votos: Number(ganador.votos), porcentaje: Number(ganador.porcentaje),
      };
    }
    return porCircuito;
  }, [historicos2025]);

  const codigoCircuitoHistoricoSeleccionado = circuitoResultadoSeleccionado.replace(/^0+/, '');
  const partidosCircuito2025 = circuitoResultadoSeleccionado
    ? historicos2025
        .filter((fila) => fila.circuito.replace(/^0+/, '') === codigoCircuitoHistoricoSeleccionado)
        .sort((a, b) => b.votos - a.votos)
    : [];

  const partidosMunicipio2025 = historicos2025
    .filter((fila) => fila.circuito === 'TOTAL')
    .sort((a, b) => b.votos - a.votos);
  const totalVotosMunicipio2025 = partidosMunicipio2025.reduce((total, fila) => total + Number(fila.votos || 0), 0);

  const filasComparacion2025 = historicos2025.filter((fila) =>
    fila.circuito === (circuitoResultadoSeleccionado || 'TOTAL')
  );
  const resultadosVotosMunicipio = [
    ...partidosMunicipio.map((partido) => ({
      key: partido.partido_id,
      nombre: partido.nombre,
      color: partido.color,
      candidato: partido.candidato,
      votos: partido.votos,
    })),
    { key: 'votos-blancos', nombre: 'Votos en blanco', color: '#64748b', votos: votosBlancosMunicipio },
    { key: 'votos-nulos', nombre: 'Votos nulos', color: '#8b5cf6', votos: votosNulosMunicipio },
  ].filter((item) => item.votos > 0);
  const mesasAmbitoEscrutinioPublico = mapaPrincipal === 'circuitos' && circuitoResultadoSeleccionado
    ? mesasCircuitoResultados
    : mapaPrincipal === 'colegios' && colegioSeleccionadoPublico
      ? mesasDelColegio
      : mapaPrincipal === 'mesas'
        ? (mesaSeleccionadaPublica ? mesasPublicas.filter(m => m.id === mesaSeleccionadaPublica) : [])
        : mesasPublicas;
  const partidosAmbitoEscrutinioPublico = sumarPartidos(mesasAmbitoEscrutinioPublico);
  const votosBlancosAmbitoEscrutinioPublico = mesasAmbitoEscrutinioPublico.reduce((n, m) => n + (escrutinioPublicoPorMesa.get(m.id)?.votos_blancos || 0), 0);
  const votosNulosAmbitoEscrutinioPublico = mesasAmbitoEscrutinioPublico.reduce((n, m) => n + (escrutinioPublicoPorMesa.get(m.id)?.votos_nulos || 0), 0);
  const votosEmitidosEnMesasCerradasAmbito = mesasAmbitoEscrutinioPublico
    .filter(m => escrutinioPublicoPorMesa.has(m.id))
    .reduce((total, mesa) => total + (participacionPublicaPorMesa.get(mesa.id)?.votantes || 0), 0);
  const votosOtrasFuerzasAmbito = Math.max(
    0,
    votosEmitidosEnMesasCerradasAmbito
      - partidosAmbitoEscrutinioPublico.reduce((n, p) => n + p.votos, 0)
      - votosBlancosAmbitoEscrutinioPublico
      - votosNulosAmbitoEscrutinioPublico
  );
  const totalVotosAmbitoEscrutinioPublico = partidosAmbitoEscrutinioPublico.reduce((n, p) => n + p.votos, 0) + votosOtrasFuerzasAmbito + votosBlancosAmbitoEscrutinioPublico + votosNulosAmbitoEscrutinioPublico;
  const mesasConEscrutinioAmbitoPublico = mesasAmbitoEscrutinioPublico.filter(m => escrutinioPublicoPorMesa.has(m.id)).length;
  const porcentajeMesasEscrutadasAmbitoPublico = mesasAmbitoEscrutinioPublico.length ? mesasConEscrutinioAmbitoPublico / mesasAmbitoEscrutinioPublico.length * 100 : 0;
  const tituloAmbitoEscrutinioPublico = mapaPrincipal === 'circuitos' && circuitoResultadoSeleccionado
    ? etiquetaCircuito(circuitoResultadoSeleccionado)
    : mapaPrincipal === 'colegios' && colegioSeleccionadoPublico
      ? (colegiosPublicos.find(c => c.id === colegioSeleccionadoPublico)?.nombre || 'Colegio seleccionado')
      : mapaPrincipal === 'mesas' && mesaSeleccionadaPublica
        ? 'Mesa ' + (mesasPublicas.find(m => m.id === mesaSeleccionadaPublica)?.numero || '')
        : mapaPrincipal === 'mesas' ? 'Seleccioná una mesa' : 'La Matanza';
  const resultadosVotosAmbitoEscrutinioPublico = [
    ...partidosAmbitoEscrutinioPublico.map(p => ({ key: p.partido_id, nombre: p.nombre, color: p.color, candidato: p.candidato, listas: p.listas || [], votos: p.votos })),
    { key: 'otras-fuerzas', nombre: 'Otras fuerzas', color: '#16a34a', votos: votosOtrasFuerzasAmbito },
    { key: 'votos-blancos', nombre: 'Votos en blanco', color: '#64748b', votos: votosBlancosAmbitoEscrutinioPublico },
    { key: 'votos-nulos', nombre: 'Votos nulos', color: '#8b5cf6', votos: votosNulosAmbitoEscrutinioPublico },
  ].filter(item => item.votos > 0).sort((a, b) => b.votos - a.votos);
  const mesasMunicipioConEscrutinio = mesasActivasMunicipio.filter((mesa) => escrutinioPublicoPorMesa.has(mesa.id)).length;
  const porcentajeMesasCerradasMunicipio = mesasActivasMunicipio.length
    ? (mesasMunicipioConEscrutinio / mesasActivasMunicipio.length) * 100
    : 0;
  const avanceCierrePorCircuito = CIRCUITOS_ELECTORALES.map((codigo) => {
    const idsColegios = new Set(
      colegiosPublicos
        .filter((colegio) => normalizarCodigoCircuito(String(colegio.circuito || '')) === normalizarCodigoCircuito(codigo))
        .map((colegio) => colegio.id)
    );
    const mesasDelCircuito = mesasActivasMunicipio.filter((mesa) => idsColegios.has(mesa.colegio_id));
    const cerradas = mesasDelCircuito.filter((mesa) => escrutinioPublicoPorMesa.has(mesa.id)).length;
    return {
      codigo,
      total: mesasDelCircuito.length,
      cerradas,
      porcentaje: mesasDelCircuito.length ? (cerradas / mesasDelCircuito.length) * 100 : 0,
    };
  });

  const colegioPorId = useMemo(() => Object.fromEntries(colegios.map((c) => [c.id, c])), [colegios]);
  const electoresMesaActiva = Number(mesaActiva?.electores_habilitados || 0);
  const ultimoHorarioGuardado = HORARIOS_PARTICIPACION.filter((hora) => franjasGuardadas[hora] !== undefined).slice(-1)[0] || '';
  const indiceSiguienteFranja = HORARIOS_PARTICIPACION.findIndex((hora) => franjasGuardadas[hora] === undefined);
  const indiceFranjaSeleccionada = HORARIOS_PARTICIPACION.indexOf(franjaHora);
  const horaPreviaSeleccionada = indiceFranjaSeleccionada > 0 ? HORARIOS_PARTICIPACION[indiceFranjaSeleccionada - 1] : '';
  const acumuladoPreviaSeleccionada = horaPreviaSeleccionada && franjasGuardadas[horaPreviaSeleccionada] !== undefined
    ? Number(franjasGuardadas[horaPreviaSeleccionada])
    : null;
  const hayValorEnEdicion = votantes.trim() !== '';
  const votantesActuales = hayValorEnEdicion
    ? Number(votantes)
    : acumuladoPreviaSeleccionada ?? (ultimoHorarioGuardado ? Number(franjasGuardadas[ultimoHorarioGuardado]) : 0);
  const totalesPorCategoria = (['gobernador','senadores','intendente','concejales'] as const).map((categoria) => {
    const votosCategoria = votosPorCategoria[categoria] || {};
    const fuerzas = modalidadElectoral === 'paso'
      ? listasElectorales.filter((lista) => lista.activo).reduce((total, lista) => total + (Number(votosCategoria[lista.id] || 0) || 0), 0)
      : partidos.filter((partido) => partido.activo).reduce((total, partido) => total + (Number(votosCategoria[partido.id] || 0) || 0), 0);
    const total = fuerzas + (Number(blancosPorCategoria[categoria] || 0) || 0) + (Number(nulosPorCategoria[categoria] || 0) || 0);
    return { categoria, fuerzas, total, disponibles: Math.max(0,(votantesUltimoRegistro ?? 0)-total) };
  });
  const escrutinioSuperaParticipacion = votantesUltimoRegistro !== null && totalesPorCategoria.some((item) => item.total > votantesUltimoRegistro || item.fuerzas > votantesUltimoRegistro);
  const porcentajeParticipacionActual = electoresMesaActiva > 0 && Number.isFinite(votantesActuales)
    ? Math.max(0, Math.min(100, (votantesActuales / electoresMesaActiva) * 100))
    : 0;
  const porcentajeParticipacionRedondeado = Math.round(porcentajeParticipacionActual);

  return (
    <section className="e27-shell">
      <header className="e27-header">
        <div className="e27-heading">
          <span className="e27-kicker">OBSERVATORIO · LA MATANZA</span>
          <h1>Elecciones <em>2027</em></h1>
          <p>Seguimiento electoral, participación y resultados oficiales validados.</p>
        </div>
        <div className="e27-header-actions">
          <span className={`e27-connection e27-connection-${estadoConexion}`}>
            <i /> {estadoConexion === 'conectado' ? 'Supabase conectado' : estadoConexion === 'error' ? 'Sin conexión con Supabase' : 'Verificando Supabase…'}
          </span>
          <button
            type="button"
            className="e27-white-button e27-refresh-button"
            onClick={() => void actualizarDatos()}
            disabled={actualizandoDatos || Boolean(mesaActiva)}
            title={ultimaActualizacion ? `Última actualización: ${ultimaActualizacion.toLocaleTimeString('es-AR')}` : 'Actualización automática cada 15 segundos'}
          >
            {actualizandoDatos ? 'Actualizando…' : '↻ Actualizar datos'}
          </button>
          {!perfil ? (
            <button type="button" className="e27-white-button e27-admin-access-button" onClick={() => { setError(''); setMostrarLogin(true); }}>Administración</button>
          ) : (
            <div className="e27-session">
              <span className="e27-session-identity">
                <strong>{perfil.nombre.trim().toLowerCase() === (perfil.rol === 'administrador_general' ? 'administrador general' : 'responsable de escuela') ? 'Sesión activa' : perfil.nombre}</strong>
                <small>{perfil.rol === 'administrador_general' ? 'Administrador General' : 'Responsable de Escuela'}</small>
              </span>
              <button type="button" className="e27-white-button e27-white-button-small" onClick={cerrarSesion}>Cerrar sesión</button>
            </div>
          )}
        </div>
      </header>

      {!perfil ? (
        <>
          <nav className="e27-public-topnav" aria-label="Secciones del observatorio">
            <button className={`e27-public-nav-primary ${vista === 'municipio' ? 'is-active' : ''}`} onClick={() => setVista('municipio')}>Escrutinio 2027</button>
            <div className="e27-public-nav-secondary e27-public-nav-secondary-single">
              <button className={vista === 'comparativas' ? 'is-active' : ''} onClick={() => { setComparativaCategoria('concejales'); setVista('comparativas'); }}>Comparativa histórica</button>
            </div>
          </nav>


          {vista === 'mesas' ? (
            <section className="e27-comparativas e27-mesas-consulta">
              <div className="e27-panel e27-comparativas-intro">
                <span className="e27-kicker">CONSULTA DETALLADA · ELECCIONES 2027</span>
                <h2>Mesas Electorales</h2>
                <p>Seleccioná un circuito, un establecimiento y una mesa para consultar el padrón, la participación registrada y los resultados del escrutinio publicado.</p>
                <div className="e27-mesas-filters">
                  <label>CIRCUITO ELECTORAL
                    <select value={mesaCircuitoFiltro} onChange={e=>{setMesaCircuitoFiltro(e.target.value);setMesaColegioFiltro('');setMesaSeleccionadaPublica('');}}>
                      <option value="">Seleccionar circuito</option>
                      {CIRCUITOS_ELECTORALES.map(c=>{const codigo=normalizarCodigoCircuito(c);return <option key={codigo} value={codigo}>{etiquetaCircuito(codigo)}</option>;})}
                    </select>
                  </label>
                  <label>COLEGIO
                    <select value={mesaColegioFiltro} onChange={e=>{setMesaColegioFiltro(e.target.value);setMesaSeleccionadaPublica('');}} disabled={!mesaCircuitoFiltro}>
                      <option value="">Seleccionar colegio</option>
                      {colegiosPublicos.filter(colegio=>normalizarCodigoCircuito(String(colegio.circuito||''))===mesaCircuitoFiltro).map(colegio=><option key={colegio.id} value={colegio.id}>{colegio.nombre}</option>)}
                    </select>
                  </label>
                  <label>MESA
                    <select value={mesaSeleccionadaPublica} onChange={e=>setMesaSeleccionadaPublica(e.target.value)} disabled={!mesaColegioFiltro}>
                      <option value="">Seleccionar mesa</option>
                      {mesasPublicas.filter(mesa=>mesa.colegio_id===mesaColegioFiltro).sort((a,b)=>a.numero-b.numero).map(mesa=><option key={mesa.id} value={mesa.id}>Mesa {mesa.numero}</option>)}
                    </select>
                  </label>
                </div>
                {!mesaCircuitoFiltro && <div className="e27-mesas-empty">Elegí un circuito electoral para comenzar la consulta.</div>}
                {mesaCircuitoFiltro && !mesaColegioFiltro && <div className="e27-mesas-empty">Hay {colegiosPublicos.filter(colegio=>normalizarCodigoCircuito(String(colegio.circuito||''))===mesaCircuitoFiltro).length} establecimientos activos en este circuito. Seleccioná uno para continuar.</div>}
                {mesaColegioFiltro && !mesaSeleccionadaPublica && <div className="e27-mesas-empty">Seleccioná una mesa del establecimiento para consultar su información.</div>}
                {mesaSeleccionadaPublica && (() => {
                  const mesa=mesasPublicas.find(item=>item.id===mesaSeleccionadaPublica);
                  const colegio=colegiosPublicos.find(item=>item.id===mesaColegioFiltro);
                  if(!mesa) return <div className="e27-mesas-empty">No se encontró la mesa seleccionada.</div>;
                  const participacion=participacionPublicaPorMesa.get(mesa.id);
                  const escrutinio=escrutinioPublicoPorMesa.get(mesa.id);
                  const habilitados=Number(mesa.electores_habilitados||0);
                  const votantesRegistrados=participacion?.votantes ?? null;
                  const porcentaje=votantesRegistrados!==null&&habilitados>0?Math.min(100,votantesRegistrados/habilitados*100):null;
                  const partidosMesa=escrutinio?.partidos||[];
                  const blancos=Number(escrutinio?.votos_blancos||0);
                  const nulos=Number(escrutinio?.votos_nulos||0);
                  const totalPartidos=partidosMesa.reduce((suma,item)=>suma+item.votos,0);
                  const totalEscrutado=totalPartidos+blancos+nulos;
                  return <div className="e27-mesa-detail">
                    <div className="e27-mesa-detail-heading"><div><span className="e27-kicker">DETALLE DE LA MESA</span><h3>{colegio?.nombre||'Establecimiento'} · Mesa {mesa.numero}</h3><p>{etiquetaCircuito(mesaCircuitoFiltro)}</p></div><span className="e27-mesa-status">{escrutinio?'Escrutinio publicado':'En seguimiento'}</span></div>
                    <section className="e27-mesa-participation">
                      <div className="e27-mesa-section-title"><div><span className="e27-kicker">PARTICIPACIÓN</span><h4>Participación de la mesa</h4></div><strong>{porcentaje===null?'—':porcentaje.toFixed(1)+'%'}</strong></div>
                      <div className="e27-mesa-stats">
                        <article><small>PERSONAS EN EL PADRÓN</small><b>{habilitados?numeroAR(habilitados):'Sin dato'}</b></article>
                        <article><small>PERSONAS QUE VOTARON</small><b>{votantesRegistrados===null?'Sin reporte':numeroAR(votantesRegistrados)}</b></article>
                        <article><small>ÚLTIMO HORARIO REGISTRADO</small><b>{participacion?.hora||'Sin reporte'}</b></article>
                      </div>
                      <div className="e27-published-track"><span style={{width:porcentaje===null?'0%':`${porcentaje}%`}} /></div>
                      <small className="e27-mesa-note">Se muestra el último registro de participación aprobado y publicado para esta mesa.</small>
                    </section>
                    <section className="e27-mesa-results">
                      <div className="e27-mesa-section-title"><div><span className="e27-kicker">ESCRUTINIO</span><h4>Resultados de la mesa</h4></div><strong>{escrutinio?numeroAR(totalEscrutado)+' votos':'—'}</strong></div>
                      {escrutinio ? <>
                        <div className="e27-mesa-party-list">
                          {partidosMesa.map(item=>{const pct=totalEscrutado>0?item.votos/totalEscrutado*100:0;return <article className="e27-mesa-party" key={item.partido_id}><div><i style={{background:item.color}}/><span>{item.nombre}</span><b>{pct.toFixed(1)}%</b></div><div className="e27-published-track"><span style={{width:`${Math.min(100,pct)}%`,background:item.color}}/></div><small>{numeroAR(item.votos)} votos</small></article>;})}
                        </div>
                        <div className="e27-mesa-vote-extras"><span>Votos en blanco <b>{numeroAR(blancos)}</b></span><span>Votos nulos <b>{numeroAR(nulos)}</b></span><span>Total escrutado <b>{numeroAR(totalEscrutado)}</b></span></div>
                      </> : <div className="e27-mesas-empty">Todavía no hay un escrutinio aprobado y publicado para esta mesa. Los resultados aparecerán cuando se valide el acta.</div>}
                    </section>
                  </div>;
                })()}
              </div>
            </section>
          ) : vista === 'comparativas' ? (
            <section className="e27-comparativas">
              <div className="e27-panel e27-comparativas-intro">
                <span className="e27-kicker">OBSERVATORIO ELECTORAL · LA MATANZA</span>
                <h2>Comparación histórica</h2>
                <p>Resultados, participación y composición legislativa. Las comparaciones se separan por tipo de elección; cuando no hay datos cargados, se informa como pendiente y no se estiman cifras.</p>
                <div className="e27-historico-territorio">
                  <button className={historicoTerritorio==='TOTAL'?'is-active':''} onClick={()=>{setHistoricoTerritorio('TOTAL');setHistoricoCircuito('');}}>Total Matanza</button>
                  <button className={historicoTerritorio==='CIRCUITO'?'is-active':''} onClick={()=>setHistoricoTerritorio('CIRCUITO')}>Total circuito</button>
                </div>
                {historicoTerritorio==='CIRCUITO' && <label className="e27-historico-circuito">CIRCUITO ELECTORAL
                  <select value={historicoCircuito} onChange={e=>setHistoricoCircuito(e.target.value)}>
                    <option value="">Seleccionar circuito</option>
                    {CIRCUITOS_ELECTORALES.filter(codigo=>resultadosHistoricos.some(x=>x.circuito===codigo)).map(codigo=><option key={codigo} value={codigo}>{etiquetaCircuito(codigo)}</option>)}
                  </select>
                </label>}
                <div className="e27-comparativa-mode-switch">
<button type="button" className={modoComparativa==='resultados'?'is-active':''} onClick={()=>setModoComparativa('resultados')}>1 · Resultados históricos</button>
<button type="button" className={modoComparativa==='graficos'?'is-active':''} onClick={()=>setModoComparativa('graficos')}>2 · Gráficos comparativos</button></div>
<div className="e27-historico-year-picker"><strong>{modoComparativa==='resultados'?'SELECCIONÁ EL AÑO':'AÑOS A COMPARAR'}</strong>
<div className="e27-historico-year-list">{[2015,2017,2019,2021,2023,2025].map(anio=><button type="button" key={anio} className={modoComparativa==='resultados'?(historicoAnio===String(anio)?'is-active':''):(historicoElecciones.some(k=>k.startsWith(anio+'|'))?'is-active':'')} onClick={()=>{if(modoComparativa==='resultados'){setHistoricoAnio(String(anio));setHistoricoTipo(anio===2025?'provincial':'general');}else setHistoricoElecciones(cur=>{const rest=cur.filter(k=>!k.startsWith(anio+'|'));const add=anio===2025?['2025|provincial','2025|nacional']:[anio+'|general'];return [...rest,...add].sort((x,y)=>Number(x.split('|')[0])-Number(y.split('|')[0]));});}}>{anio}</button>)}</div>
{modoComparativa==='resultados'?<div className="e27-historico-type-list"><strong>TIPO DE ELECCIÓN</strong>{(historicoAnio==='2025'?[{value:'provincial',label:'Provinciales generales'},{value:'nacional',label:'Legislativas nacionales'}]:[{value:'general',label:historicoAnio==='2017'||historicoAnio==='2021'?'Legislativas generales':'Generales'}]).map(opt=><button type="button" key={opt.value} className={historicoTipo===opt.value?'is-active':''} onClick={()=>setHistoricoTipo(opt.value)}>{opt.label}</button>)}
<label className="e27-historico-category">CATEGORÍA<select value={comparativaCategoria} onChange={e=>setComparativaCategoria(e.target.value as typeof comparativaCategoria)}><option value="concejales">Concejales</option><option value="consejeros_escolares">Consejeros escolares</option></select></label></div>:<div className="e27-historico-election-picker"><strong>ELECCIONES A COMPARAR</strong><span>Seleccioná qué elecciones querés superponer.</span><div className="e27-historico-election-list">{[{key:'2015|general',label:'2015 · Generales'},{key:'2017|general',label:'2017 · Legislativas'},{key:'2019|general',label:'2019 · Generales'},{key:'2021|general',label:'2021 · Legislativas'},{key:'2023|general',label:'2023 · Generales'},{key:'2025|provincial',label:'2025 · Provinciales'},{key:'2025|nacional',label:'2025 · Legislativas nacionales'}].map(e=><button type="button" key={e.key} className={historicoElecciones.includes(e.key)?'is-selected':''} onClick={()=>setHistoricoElecciones(cur=>cur.includes(e.key)?cur.filter(k=>k!==e.key):[...cur,e.key])}>{historicoElecciones.includes(e.key)?'✓ ':''}{e.label}</button>)}</div><label className="e27-historico-category">CATEGORÍA<select value={comparativaCategoria} onChange={e=>setComparativaCategoria(e.target.value as typeof comparativaCategoria)}><option value="concejales">Concejales</option><option value="consejeros_escolares">Consejeros escolares</option></select></label></div>}</div>
              </div>
              <div className="e27-comparativa-grid">
                <article className="e27-panel e27-comparativa-card e27-historico-results-card">
                  <span className="e27-kicker">{historicoTerritorio==='TOTAL'?'RESULTADOS · TOTAL MATANZA':`RESULTADOS · CIRCUITO ${historicoCircuito||'A SELECCIONAR'}`}</span>
                  {modoComparativa==='resultados'?<>
                    <h3>Resultados históricos</h3>
                    {(()=>{const circuito=historicoTerritorio==='TOTAL'?'TOTAL':historicoCircuito;const filas=[...resultadosHistoricos.filter(x=>x.circuito!=='TOTAL'||![2015,2017,2019,2021,2023,2025].includes(x.anio)),...RESULTADOS_HISTORICOS_DISTRITO,...RESULTADOS_2025_CONCEJALES].filter(x=>x.anio===Number(historicoAnio)&&x.tipo_eleccion===historicoTipo&&x.categoria===comparativaCategoria&&x.circuito===circuito).sort((a,b)=>b.votos-a.votos);const titulo=({general:'Generales / legislativas',paso:'PASO',balotaje:'Ballotage',provincial:'Provinciales generales',nacional:'Legislativas nacionales'} as Record<string,string>)[historicoTipo]||historicoTipo;const esEspecial=(x:ResultadoComparativo)=>/blanco|nulo/i.test(x.partido_nombre);const especiales=filas.filter(esEspecial);const fuerzas=filas.filter(x=>!esEspecial(x));const principales=fuerzas.slice(0,4);const otras=fuerzas.slice(4);const otraSeleccionada=otras.find(x=>x.espacio_clave===historicoOtraFuerza);const sumaOtras=otras.reduce((acc,x)=>({votos:acc.votos+Number(x.votos||0),porcentaje:acc.porcentaje+Number(x.porcentaje||0)}),{votos:0,porcentaje:0});return <section className="e27-historico-election-result"><h4>{historicoAnio} · {titulo}</h4>{filas.length?<div className="e27-historical-results">
                      {principales.map(x=><div className="e27-historical-row" key={x.id}><div className="e27-historical-party"><i style={{background:x.partido_color}}/><strong>{x.partido_nombre}</strong></div><strong className="e27-historical-percent">{Number(x.porcentaje).toFixed(2)}%</strong><div className="e27-historical-track"><i style={{background:x.partido_color,width:`${Math.max(0,Math.min(100,Number(x.porcentaje)))}%`}}/></div><small>{x.votos_informados===false?'Cantidad de votos no informada':`${numeroAR(Number(x.votos))} votos`}</small></div>)}
                      {otras.length>0&&<div className="e27-historical-other"><div className="e27-historical-row"><div className="e27-historical-party"><i style={{background:'#8495a5'}}/><strong>Otras fuerzas ({otras.length})</strong></div><strong className="e27-historical-percent">{sumaOtras.porcentaje.toFixed(2)}%</strong><div className="e27-historical-track"><i style={{background:'#8495a5',width:`${Math.max(0,Math.min(100,sumaOtras.porcentaje))}%`}}/></div><small>{numeroAR(sumaOtras.votos)} votos</small></div><label className="e27-historical-search">BUSCAR OTRA FUERZA<select value={historicoOtraFuerza} onChange={e=>setHistoricoOtraFuerza(e.target.value)}><option value="">Seleccionar fuerza política</option>{otras.map(x=><option key={x.espacio_clave} value={x.espacio_clave}>{x.partido_nombre}</option>)}</select></label>{otraSeleccionada&&<div className="e27-historical-row e27-historical-selected"><div className="e27-historical-party"><i style={{background:otraSeleccionada.partido_color}}/><strong>{otraSeleccionada.partido_nombre}</strong></div><strong className="e27-historical-percent">{Number(otraSeleccionada.porcentaje).toFixed(2)}%</strong><div className="e27-historical-track"><i style={{background:otraSeleccionada.partido_color,width:`${Math.max(0,Math.min(100,Number(otraSeleccionada.porcentaje)))}%`}}/></div><small>{otraSeleccionada.votos_informados===false?'Cantidad de votos no informada':`${numeroAR(Number(otraSeleccionada.votos))} votos`}</small></div>}</div>}
                      {especiales.map(x=><div className="e27-historical-row e27-historical-special" key={x.id}><div className="e27-historical-party"><i style={{background:/blanco/i.test(x.partido_nombre)?'#64748b':'#8b5cf6'}}/><strong>{x.partido_nombre}</strong></div><strong className="e27-historical-percent">{Number(x.porcentaje).toFixed(2)}%</strong><div className="e27-historical-track"><i style={{background:/blanco/i.test(x.partido_nombre)?'#64748b':'#8b5cf6',width:`${Math.max(0,Math.min(100,Number(x.porcentaje)))}%`}}/></div><small>{numeroAR(Number(x.votos))} votos</small></div>)}
                      <small className="e27-historical-source">{filas.every(x=>x.verificado)?'Fuente verificada':'Pendiente de verificación'} · {filas[0]?.fuente||'Sin fuente registrada'} · Distrito 061</small>
                    </div>:<div className="e27-historical-empty"><strong>Datos pendientes</strong><span>No hay resultados cargados para esta elección y territorio.</span></div>}</section>})()}
                                    </>:<>
                    <h3>Gráficos comparativos</h3>
                    <div className="e27-historico-election-picker"><strong>ELECCIONES A COMPARAR</strong><span>Seleccioná los años que querés incluir en la evolución.</span>
                      <div className="e27-historico-year-list">{[2015,2017,2019,2021,2023,2025].map(anio=><button type="button" key={anio} className={historicoElecciones.some(k=>k.startsWith(anio+'|'))?'is-active':''} onClick={()=>setHistoricoElecciones(cur=>{const rest=cur.filter(k=>!k.startsWith(anio+'|'));const add=anio===2025?['2025|provincial','2025|nacional']:[anio+'|general'];return [...rest,...add].sort((a,b)=>Number(a.split('|')[0])-Number(b.split('|')[0]));})}>{anio}</button>)}</div>
                      <div className="e27-historico-election-list">{[{key:'2015|general',label:'2015 · Generales'},{key:'2017|general',label:'2017 · Legislativas'},{key:'2019|general',label:'2019 · Generales'},{key:'2021|general',label:'2021 · Legislativas'},{key:'2023|general',label:'2023 · Generales'},{key:'2025|provincial',label:'2025 · Provinciales'},{key:'2025|nacional',label:'2025 · Legislativas nacionales'}].map(e=><button type="button" key={e.key} className={historicoElecciones.includes(e.key)?'is-selected':''} onClick={()=>setHistoricoElecciones(cur=>cur.includes(e.key)?cur.filter(k=>k!==e.key):[...cur,e.key])}>{historicoElecciones.includes(e.key)?'✓ ':''}{e.label}</button>)}</div>
                      <label className="e27-historico-category">CATEGORÍA<select value={comparativaCategoria} onChange={e=>setComparativaCategoria(e.target.value as typeof comparativaCategoria)}><option value="concejales">Concejales</option><option value="consejeros_escolares">Consejeros escolares</option></select></label>
                    </div>
                    <div className="e27-historico-force-filter"><strong>FILTRAR FUERZAS POLÍTICAS</strong><div>{[...new Map([...resultadosHistoricos,...RESULTADOS_HISTORICOS_DISTRITO,...RESULTADOS_2025_CONCEJALES].filter(x=>x.categoria===comparativaCategoria).map(x=>[x.espacio_clave,{key:x.espacio_clave,name:x.partido_nombre,color:x.partido_color}])).values()].map(p=><label key={p.key}><input type="checkbox" checked={historicoFuerzas.length===0||historicoFuerzas.includes(p.key)} onChange={e=>setHistoricoFuerzas(cur=>e.target.checked?[...cur,p.key]:cur.filter(k=>k!==p.key))}/><i style={{background:p.color}}/>{p.name}</label>)}</div><small>Sin filtros seleccionados se muestran todas las fuerzas.</small></div>
                    {(()=>{const elecciones=historicoElecciones.map(key=>{const [anio,tipo]=key.split('|');return {key,anio:Number(anio),tipo};}).sort((a,b)=>a.anio-b.anio);const circuito=historicoTerritorio==='TOTAL'?'TOTAL':historicoCircuito;const datosBase=[...resultadosHistoricos.filter(x=>x.circuito!=='TOTAL'||![2015,2017,2019,2021,2023,2025].includes(x.anio)),...RESULTADOS_HISTORICOS_DISTRITO,...RESULTADOS_2025_CONCEJALES];const datos=datosBase.filter(x=>x.categoria===comparativaCategoria&&x.circuito===circuito&&elecciones.some(e=>e.anio===x.anio&&e.tipo===x.tipo_eleccion)&&(historicoFuerzas.length===0||historicoFuerzas.includes(x.espacio_clave)));const fuerzas=[...new Map(datos.map(x=>[x.espacio_clave,{key:x.espacio_clave,name:x.partido_nombre,color:x.partido_color}])).values()];const width=640,height=260,left=42,right=18,top=18,bottom=42,plotW=width-left-right,plotH=height-top-bottom;const xAt=(i:number)=>left+(elecciones.length<=1?plotW/2:i*plotW/(elecciones.length-1));const yAt=(v:number)=>top+plotH-(Math.max(0,Math.min(70,v))/70)*plotH;return <section className="e27-historico-evolution"><div className="e27-historico-evolution-heading"><div><strong>EVOLUCIÓN DEL PORCENTAJE</strong><small>La línea se actualiza al cambiar las elecciones o las fuerzas seleccionadas.</small></div><span>0–70%</span></div>{elecciones.length&&datos.length?<><div className="e27-historico-chart-scroll"><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Evolución porcentual de fuerzas políticas">{[0,10,20,30,40,50,60,70].map(t=><g key={t}><line x1={left} x2={width-right} y1={yAt(t)} y2={yAt(t)} stroke="#e3edf2" strokeDasharray="3 4"/><text x={left-9} y={yAt(t)+4} textAnchor="end" fontSize="10" fill="#718b99">{t}%</text></g>)}{fuerzas.map(f=>{const pts=elecciones.map((e,i)=>{const d=datos.find(x=>x.anio===e.anio&&x.tipo_eleccion===e.tipo&&x.espacio_clave===f.key);return d?{x:xAt(i),y:yAt(Number(d.porcentaje)),d}:null}).filter(Boolean) as Array<{x:number;y:number;d:ResultadoComparativo}>;return pts.length?<g key={f.key}><polyline points={pts.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke={f.color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>{pts.map((p,i)=><circle key={i} cx={p.x} cy={p.y} r="5" fill={f.color} stroke="#fff" strokeWidth="2"><title>{f.name}: {Number(p.d.porcentaje).toFixed(2)}%</title></circle>)}</g>:null})}{elecciones.map((e,i)=><text key={e.key} x={xAt(i)} y={height-13} textAnchor="middle" fontSize="10" fill="#547487">{e.anio}</text>)}</svg></div><div className="e27-historico-chart-legend">{fuerzas.map(f=><span key={f.key}><i style={{background:f.color}}/>{f.name}</span>)}</div></>:<div className="e27-historical-empty"><strong>Sin datos suficientes para graficar</strong><span>El gráfico se completa cuando hay resultados para las elecciones seleccionadas.</span></div>}</section>})()}
                  </>}
                </article>
                <article className="e27-panel e27-comparativa-card">
                  <span className="e27-kicker">COMPOSICIÓN LEGISLATIVA</span>
                  <h3>{comparativaOrganismo==='concejo_deliberante'?'Concejo Deliberante':'Consejo Escolar'} · {comparativaAnio}</h3>
                  <label className="e27-organismo-select">ORGANISMO
                    <select value={comparativaOrganismo} onChange={e=>setComparativaOrganismo(e.target.value as typeof comparativaOrganismo)}>
                      <option value="concejo_deliberante">Concejo Deliberante</option><option value="consejo_escolar">Consejo Escolar</option>
                    </select>
                  </label>
                  <label className="e27-organismo-select">AÑO
                    <select value={comparativaAnio} onChange={e=>setComparativaAnio(e.target.value as typeof comparativaAnio)}>
                      <option value="2023">2023</option><option value="2025">2025</option><option value="2027">2027</option>
                    </select>
                  </label>
                  {(() => {
                    const anio=Number(comparativaAnio);
                    // Continuidad de espacios: Unión por la Patria -> Fuerza Patria.
                    // La Libertad Avanza y Juntos por el Cambio mantienen una única identidad histórica.
                    // Bancas vigentes al inicio del período 2021-2023, según los datos confirmados.
                    // Frente de Todos / Unión por la Patria / Fuerza Patria se agrupan como una misma fuerza.
                    const base2021=[
                      {id:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',bancas:6},
                      {id:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',bancas:0},
                      {id:'juntos-por-el-cambio',partido_nombre:'Juntos por el Cambio',partido_color:'#E2B52B',bancas:4},
                      {id:'fit-u',partido_nombre:'Frente de Izquierda',partido_color:'#D34A4A',bancas:2},
                    ];
                    const ganadas2023=bancasHistoricas
                      .filter(x=>x.anio===2023&&x.tipo_eleccion==='general'&&x.organismo===comparativaOrganismo)
                      .map((x:any)=>({
                        id:x.espacio_clave==='up'?'fuerza-patria':x.espacio_clave==='lla'?'la-libertad-avanza':x.espacio_clave==='jxc'?'juntos-por-el-cambio':x.espacio_clave==='fit-u'?'fit-u':x.espacio_clave,
                        partido_nombre:x.partido_nombre==='Unión por la Patria'?'Fuerza Patria':x.partido_nombre,
                        partido_color:x.partido_color,
                        bancas:Number(x.bancas||0)
                      }));
                    const composicion2023=base2021.map(x=>({...x,bancas:x.bancas+(ganadas2023.find(y=>y.id===x.id)?.bancas||0)}));
                    const ganadas2025=[
                      {id:'fuerza-patria',partido_nombre:'Fuerza Patria',partido_color:'#1594D2',bancas:8},
                      {id:'la-libertad-avanza',partido_nombre:'La Libertad Avanza',partido_color:'#6B4EFF',bancas:4},
                      {id:'juntos-por-el-cambio',partido_nombre:'Juntos por el Cambio',partido_color:'#E2B52B',bancas:0},
                      {id:'fit-u',partido_nombre:'Frente de Izquierda',partido_color:'#D34A4A',bancas:0},
                    ];
                    // En 2025 terminan mandato las 12 bancas elegidas en 2021.
                    const finales2025=composicion2023.map(x=>({...x,bancas:Math.max(0,x.bancas-(base2021.find(y=>y.id===x.id)?.bancas||0)+(ganadas2025.find(y=>y.id===x.id)?.bancas||0))}));
                    const resultados2027=resultadosHistoricos.filter(x=>x.anio===2027&&x.tipo_eleccion==='general'&&x.categoria==='concejales'&&x.circuito==='TOTAL');
                    const ganadas2027=calcularBancasDHondt(resultados2027,12);
                    const ganadas=anio===2023?ganadas2023:anio===2025?ganadas2025:comparativaOrganismo==='concejo_deliberante'?ganadas2027:[];
                    const composicionActiva=anio===2023?composicion2023:anio===2025?finales2025:[];
                    const totalBancas=24;
                    const totalRenovadas=12;
                    const fuerzas2027=[...base2021,...ganadas2027.filter(y=>!base2021.some(x=>x.id===(y.clave==='up'?'fuerza-patria':y.clave==='lla'?'la-libertad-avanza':y.clave==='jxc'?'juntos-por-el-cambio':y.clave==='fit-u'?'fit-u':y.clave))).map(y=>({id:y.clave==='up'?'fuerza-patria':y.clave==='lla'?'la-libertad-avanza':y.clave==='jxc'?'juntos-por-el-cambio':y.clave==='fit-u'?'fit-u':y.clave,partido_nombre:y.nombre,partido_color:y.color,bancas:0}))];
                    const filasBase=fuerzas2027.map(x=>{
                      const actual=finales2025.find(y=>y.id===x.id)?.bancas||0;
                      const renueva=ganadas2023.find(y=>y.id===x.id)?.bancas||0;
                      const conserva=Math.max(0,actual-renueva);
                      const adquiridas=ganadas2027.find(y=>(y.clave==='up'?'fuerza-patria':y.clave==='lla'?'la-libertad-avanza':y.clave==='jxc'?'juntos-por-el-cambio':y.clave==='fit-u'?'fit-u':y.clave)===x.id)?.bancas||0;
                      return {...x,actual,renueva,conserva,adquiridas,proyectado:conserva+adquiridas};
                    });
                    const tabla=anio===2023
                      ? base2021.map(x=>({...x,previo:x.bancas,ganado:ganadas2023.find(y=>y.id===x.id)?.bancas||0,final:x.bancas+(ganadas2023.find(y=>y.id===x.id)?.bancas||0)}))
                      : anio===2025
                        ? composicion2023.map(x=>({...x,previo:x.bancas,ganado:ganadas2025.find(y=>y.id===x.id)?.bancas||0,final:finales2025.find(y=>y.id===x.id)?.bancas||0}))
                        : filasBase;
                    const asientos=anio===2023||anio===2025
                      ? composicionActiva.flatMap(x=>Array.from({length:x.bancas},()=>x.partido_color)).concat(Array(Math.max(0,24-composicionActiva.reduce((n,x)=>n+x.bancas,0))).fill('#d5dee8'))
                      : filasBase.flatMap(x=>Array.from({length:x.proyectado},()=>x.partido_color)).concat(Array(Math.max(0,24-filasBase.reduce((n,x)=>n+x.proyectado,0))).fill('#d5dee8'));
                    const totalGanadas=(ganadas as any[]).reduce((n:number,x:any)=>n+Number(x.bancas||0),0);
                    const totalAdquiridas=filasBase.reduce((n,x)=>n+x.adquiridas,0);
                    return <>
                      <div className="e27-seat-summary"><div><small>BANCAS TOTALES</small><strong>{totalBancas}</strong></div><div><small>BANCAS RENOVADAS</small><strong>{totalRenovadas}</strong></div><div><small>BANCAS ADQUIRIDAS</small><strong>{anio===2027?totalAdquiridas:totalGanadas}</strong></div></div>
                      <div className="e27-hemicycle"><svg viewBox="0 0 360 205" role="img" aria-label="Composición de 24 bancas del Concejo Deliberante">{Array.from({length:24},(_,i)=>{const ang=Math.PI+(Math.PI*(i+.5)/24);return <circle key={i} cx={180+145*Math.cos(ang)} cy={176+145*Math.sin(ang)} r="7" fill={asientos[i]||'#d5dee8'}/>;})}<path d="M35 176 Q180 -12 325 176" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="2"/></svg></div>
                      {anio===2027
                        ? <div className="e27-seat-table e27-seat-table-2027"><div className="e27-seat-table-head"><span>FUERZA POLÍTICA</span><span>ACTUAL</span><span>RENUEVA</span><span>CONSERVA</span><span>ADQUIERE</span><span>TOTAL</span></div>{filasBase.map(x=><div className="e27-seat-table-row" key={x.id}><span><i style={{background:x.partido_color}}/>{x.partido_nombre}</span><strong>{x.actual}</strong><strong>{x.renueva}</strong><strong>{x.conserva}</strong><strong>{x.adquiridas>0?'+'+x.adquiridas:'0'}</strong><strong>{x.proyectado}</strong></div>)}</div>
                        : <div className="e27-seat-table"><div className="e27-seat-table-head"><span>FUERZA POLÍTICA</span><span>ANTES</span><span>GANÓ</span><span>FINAL</span></div>{tabla.map((x:any)=><div className="e27-seat-table-row" key={x.id}><span><i style={{background:x.partido_color}}/>{x.partido_nombre}</span><strong>{x.previo===null?'—':x.previo}</strong><strong>{x.ganado>0?'+'+x.ganado:'0'}</strong><strong>{x.final===null?'—':x.final}</strong></div>)}</div>}
                      <small className="e27-data-source">{anio===2023?'Composición 2023: se suman las 12 bancas de 2021 a las bancas adjudicadas en las Generales 2023. Frente de Todos, Unión por la Patria y Fuerza Patria se consideran una misma fuerza.':anio===2025?'Composición posterior a 2025: se descuentan las bancas elegidas en 2021 que terminan mandato y se suman las bancas adjudicadas en 2025.':totalAdquiridas?'2027: las bancas que no renuevan se mantienen y las bancas adquiridas se calculan por D’Hondt sobre los resultados generales municipales cargados.':'2027: se muestran las bancas actuales y las 12 que se renuevan. Las columnas Adquiere y Total se actualizarán automáticamente cuando se carguen resultados generales municipales.'}</small>                    </>;
                  })()}
                </article>
              </div>
              <article className="e27-panel e27-comparativa-card">
                <span className="e27-kicker">PARTICIPACIÓN ELECTORAL · TOTALES MUNICIPALES</span>
                <h3>Participación 2023 y seguimiento actual</h3>
                <div className="e27-turnout-comparison">
                  <div><small>PASO 2023</small><strong>63,75%</strong><span>724.990 votantes</span></div>
                  <div><small>GENERALES 2023</small><strong>73,81%</strong><span>871.048 votantes</span></div>
                  <div><small>GENERALES 2025</small><strong>58,45%</strong><span>701.641 votantes · 1.200.368 electores</span></div>
                  <div><small>SEGUIMIENTO 2027</small><strong>—</strong><span>Se mostrará cuando haya datos oficiales publicados</span></div>
                </div>
                <p className="e27-data-source">Fuente 2025: Junta Electoral de la Provincia de Buenos Aires, escrutinio definitivo del distrito 061 · La Matanza. PASO y Generales se mantienen separados para cada año.</p>
              </article>
            </section>
          ) : vista === 'municipio' ? (

            <section className="e27-main-dashboard">
              <div className="e27-dashboard-heading"><div><span className="e27-kicker">OBSERVATORIO ELECTORAL · LA MATANZA</span><h2>Observatorio electoral 2027</h2><p>Seguimiento en tiempo real de la participación y el escrutinio.</p></div><span className="e27-live-indicator">Datos publicados</span></div>
              <div className="e27-dashboard-mode-tabs" role="tablist" aria-label="Tipo de información">
                <button type="button" role="tab" aria-selected={panelPublico==='participacion'} className={panelPublico==='participacion'?'is-active':''} onClick={()=>setPanelPublico('participacion')}>Participación</button>
                <button type="button" role="tab" aria-selected={panelPublico==='escrutinio'} className={panelPublico==='escrutinio'?'is-active':''} onClick={()=>setPanelPublico('escrutinio')}>Escrutinio</button>
              </div>
              <div className="e27-main-dashboard-grid">
                <aside className="e27-panel e27-dashboard-results">
                  {panelPublico==='participacion' ? <>
                    <span className="e27-kicker">PARTICIPACIÓN ELECTORAL</span>
                    <h3>{mapaPrincipal==='municipio'?'La Matanza · Total':mapaPrincipal==='circuitos'?(circuitoResultadoSeleccionado?etiquetaCircuito(circuitoResultadoSeleccionado):'La Matanza · Total'):mapaPrincipal==='colegios'?(colegioPoligonoSeleccionado?(colegiosPublicos.find(c=>c.id===colegioSeleccionadoPublico)?.nombre||colegioPublicoActivo?.nombre||'Colegio seleccionado'):'La Matanza · Total'):(mesaSeleccionadaPublica?'Mesa '+(mesasPublicas.find(m=>m.id===mesaSeleccionadaPublica)?.numero||''):'Participación por mesa')}</h3>
                    {mapaPrincipal==='circuitos'&&<label className="e27-public-filter e27-territory-filter">Consultar participación
                      <select value={circuitoResultadoSeleccionado} onChange={e=>{setCircuitoResultadoSeleccionado(e.target.value);setCircuitoSeleccionado(e.target.value);}}>
                        <option value="">La Matanza · Total</option>
                        {CIRCUITOS_ELECTORALES.map(c=>{const codigo=normalizarCodigoCircuito(c);return <option key={codigo} value={codigo}>{etiquetaCircuito(codigo)}</option>;})}
                      </select>
                    </label>}
                    {mapaPrincipal==='colegios'&&<label className="e27-public-filter e27-territory-filter">Consultar participación
                      <select value={colegioSeleccionadoPublico} onChange={e=>{const id=e.target.value;setColegioSeleccionadoPublico(id);const c=colegiosPublicos.find(x=>x.id===id);const poligono=c?String(c.identificador_kml||c.nombre_normalizado||c.nombre).trim():'';setColegioPoligonoSeleccionado(poligono);}}>
                        <option value="">La Matanza · Total</option>
                        {colegiosPublicos.slice().sort((a,b)=>a.nombre.localeCompare(b.nombre,'es')).map(c=><option key={c.id} value={c.id}>{c.nombre}</option>)}
                      </select>
                    </label>}
                    {(() => {
                      const mesa = mesasPublicas.find(m=>m.id===mesaSeleccionadaPublica);
                      const mesasFoco = mapaPrincipal==='municipio'||(mapaPrincipal==='circuitos'&&!circuitoResultadoSeleccionado)||(mapaPrincipal==='colegios'&&!colegioSeleccionadoPublico)?mesasPublicas:mapaPrincipal==='circuitos'?mesasCircuitoResultados:mapaPrincipal==='colegios'?mesasDelColegio:(mesa?[mesa]:[]);
                      const votantesFoco = mapaPrincipal==='municipio'||(mapaPrincipal==='circuitos'&&!circuitoResultadoSeleccionado)||(mapaPrincipal==='colegios'&&!colegioSeleccionadoPublico)?votantesMunicipio:mapaPrincipal==='circuitos'?votantesCircuitoResultado:mapaPrincipal==='colegios'?votantesColegio:(mesa?(participacionPublicaPorMesa.get(mesa.id)?.votantes||0):0);
                      const habilitadosFoco = mapaPrincipal==='municipio'||(mapaPrincipal==='circuitos'&&!circuitoResultadoSeleccionado)||(mapaPrincipal==='colegios'&&!colegioSeleccionadoPublico)?habilitadosMunicipio:mapaPrincipal==='circuitos'?habilitadosCircuitoResultado:mapaPrincipal==='colegios'?habilitadosColegio:(mesa?Number(mesa.electores_habilitados||0):0);
                      const porcentajeFoco = habilitadosFoco?Math.min(100,votantesFoco/habilitadosFoco*100):0;
                      const horaFoco = mesasFoco.map(m=>participacionPublicaPorMesa.get(m.id)?.hora||'').filter(Boolean).sort().at(-1)||'Sin registros';
                      const referencia2025 = 58.45;
                      const diferencia2025 = porcentajeFoco - referencia2025;
                      return <><div className="e27-participation-hero"><strong>{numeroAR(votantesFoco)}</strong><span>personas que votaron</span></div><div className="e27-participation-stat"><span>Electores habilitados</span><strong>{numeroAR(habilitadosFoco)}</strong></div><div className="e27-participation-stat"><span>Participación</span><strong>{porcentajeFoco.toFixed(1)}%</strong><div className="e27-dashboard-progress"><span style={{width:String(porcentajeFoco)+'%'}}/></div></div><div className="e27-turnout-2025-compare"><div className="e27-turnout-2025-heading"><span>REFERENCIA ELECCIÓN 2025</span><small>Participación definitiva · escrutinio oficial</small></div><div className="e27-turnout-2025-values"><div><small>Participación final 2025</small><strong>{referencia2025.toFixed(2).replace('.',',')}%</strong></div><div className={diferencia2025>=0?'is-ahead':'is-behind'}><small>2027 vs. resultado final 2025</small><strong>{diferencia2025>=0?'+':''}{diferencia2025.toFixed(1).replace('.',',')} pp</strong><em>{diferencia2025>=0?'Por encima':'Por debajo'}</em></div></div><div className="e27-turnout-2025-foot">Base oficial: 58,45% (701.641 votos sobre 1.200.368 electores), escrutinio definitivo de la Junta Electoral.</div></div><div className="e27-participation-stat"><span>Último horario informado</span><strong>{horaFoco}</strong></div><small className="e27-dashboard-caption">{mesasFoco.filter(m=>participacionPublicaPorMesa.has(m.id)).length} de {mesasFoco.length} mesas con datos de participación</small></>;
                    })()}
                  </> : <>
                    <span className="e27-kicker">ESCRUTINIO PUBLICADO</span>
                    <div className="e27-dashboard-category-tabs" role="group" aria-label="Categoría electoral">
                      {([['gobernador','Gobernador/a'],['senadores','Senadores/as'],['intendente','Intendente/a'],['concejales','Concejales']] as const).map(([id,label])=><button type="button" key={id} aria-pressed={categoriaPublica===id} className={categoriaPublica===id?'is-active':''} onClick={()=>{setCategoriaPublica(id);setVistaConcejales('escrutinio');}}>{label}</button>)}
                    </div>
                    <h3>Resultados en {tituloAmbitoEscrutinioPublico} · {categoriaPublica==='gobernador'?'Gobernador/a':categoriaPublica==='senadores'?'Senadores/as':categoriaPublica==='intendente'?'Intendente/a':'Concejales'}</h3>
                    <div className="e27-dashboard-total"><strong>{numeroAR(totalVotosAmbitoEscrutinioPublico)}</strong><span>votos escrutados en este ámbito</span></div>
                    <div className="e27-dashboard-progress"><span style={{width:String(porcentajeMesasEscrutadasAmbitoPublico)+'%'}}/></div>
                    <small className="e27-dashboard-caption">{numeroAR(mesasConEscrutinioAmbitoPublico)} de {numeroAR(mesasAmbitoEscrutinioPublico.length)} mesas con escrutinio publicado · {porcentajeMesasEscrutadasAmbitoPublico.toFixed(1)}%</small>
                    {resultadosVotosAmbitoEscrutinioPublico.length ? (
                      <div className="e27-party-results-list">
                        {resultadosVotosAmbitoEscrutinioPublico.map((item) => {
                          const electoresPendientesAmbito = mesasAmbitoEscrutinioPublico
                            .filter(mesa => !escrutinioPublicoPorMesa.has(mesa.id))
                            .reduce((total, mesa) => total + Number(mesa.electores_habilitados || 0), 0);
                          const votosPorPartidoAmbito = partidosCatalogoPublico
                            .filter(partido => partido.activo !== false)
                            .map(partido => ({
                              id: partido.id,
                              votos: partidosAmbitoEscrutinioPublico.find(resultado => resultado.partido_id === partido.id)?.votos || 0,
                            }))
                            .sort((a,b) => b.votos - a.votos);
                          const partidoLiderAmbito = votosPorPartidoAmbito[0];
                          const partidoSegundoAmbito = votosPorPartidoAmbito[1];
                          const partidoGanadorMatematicoId = partidoLiderAmbito && partidoLiderAmbito.votos > 0 &&
                            partidoLiderAmbito.votos > (partidoSegundoAmbito?.votos || 0) + electoresPendientesAmbito
                            ? partidoLiderAmbito.id : null;
                          const ambitoComparativo = mapaPrincipal === 'municipio' ? 'TOTAL' : mapaPrincipal === 'circuitos' ? (circuitoResultadoSeleccionado ? normalizarCodigoCircuito(circuitoResultadoSeleccionado) : 'TOTAL') : null;
                          const claveItem = claveComparativaElectoral(item.nombre, item.key);
                          const esBlanco = claveItem === '__blancos';
                          const esNulo = claveItem === '__nulos';
                          const esOtra = normalizarNombreColegio(item.nombre).includes('otras');
                          const votosPositivosAmbito = Math.max(0, totalVotosAmbitoEscrutinioPublico - votosBlancosAmbitoEscrutinioPublico - votosNulosAmbitoEscrutinioPublico);
                          const pct = esBlanco || esNulo
                            ? (totalVotosAmbitoEscrutinioPublico > 0 ? item.votos / totalVotosAmbitoEscrutinioPublico * 100 : 0)
                            : (votosPositivosAmbito > 0 ? item.votos / votosPositivosAmbito * 100 : 0);
                          const comparaCon2023 = ambitoComparativo === 'TOTAL' && categoriaPublica !== 'concejales' && categoriaPublica in RESULTADOS_2023_CARGOS;
                          let referenciaPct: number | null = null;
                          if (comparaCon2023 && !esBlanco && !esNulo && !esOtra) {
                            referenciaPct = RESULTADOS_2023_CARGOS[categoriaPublica as keyof typeof RESULTADOS_2023_CARGOS][claveItem] ?? null;
                          } else if (categoriaPublica === 'concejales' && ambitoComparativo) {
                            if (esBlanco && ambitoComparativo === 'TOTAL') referenciaPct = 3.1;
                            else if (!esBlanco && !esNulo) {
                              if (esOtra) {
                                const principales = historicos2025.filter(f => f.circuito === ambitoComparativo && ['fuerza-patria', 'la-libertad-avanza', 'fit-u'].includes(f.espacio_clave));
                                if (principales.length === 3) referenciaPct = Math.max(0, 100 - principales.reduce((sum, f) => sum + Number(f.porcentaje || 0), 0));
                              } else if (['fuerza-patria', 'la-libertad-avanza', 'fit-u'].includes(claveItem)) {
                                const referencia = historicos2025.find(f => normalizarCodigoCircuito(f.circuito) === normalizarCodigoCircuito(ambitoComparativo) && f.espacio_clave === claveItem);
                                if (referencia) referenciaPct = Number(referencia.porcentaje);
                              }
                            }
                          }
                          const variacion = referenciaPct === null || esBlanco || esNulo ? null : pct - referenciaPct;
                          const listasItem: ResultadoListaPublica[] = 'listas' in item ? ((item as typeof item & { listas?: ResultadoListaPublica[] }).listas || []).slice().sort((a: ResultadoListaPublica,b: ResultadoListaPublica)=>b.votos-a.votos) : [];
                          const tieneListas = listasItem.length > 0;
                          return (
                            <article className={'e27-party-result'+(tieneListas?' has-lists':'')} key={item.key}>
                              <div className="e27-party-result-line">
                                <span><i style={{ background: item.color }} />{item.nombre}</span>
                                <div className="e27-party-result-value">
                                  <strong>{pct.toFixed(1)}%</strong>
                                  {item.key === partidoGanadorMatematicoId && <span className="e27-mathematical-winner" title="Ganador matemático: ningún resultado pendiente puede revertir esta ventaja." aria-label="Ganador matemático"><span aria-hidden="true">✓</span></span>}
                                  {variacion !== null && <span className={`e27-variation-pill ${variacion >= 0 ? 'is-up' : 'is-down'}`}>{etiquetaVariacionPp(variacion)}</span>}
                                </div>
                              </div>
                              <div className="e27-party-result-track"><span style={{ width: `${Math.min(100, pct)}%`, background: item.color }} /></div>
                              <small>{numeroAR(item.votos)} votos · {pct.toFixed(1)}% de los votos válidos</small>
                              {'candidato' in item && item.candidato && !tieneListas ? <small className="e27-party-candidate"><b>{item.candidato}</b></small> : null}
                              {tieneListas && (
                                <details className="e27-party-lists-details">
                                  <summary><span>Ver {listasItem.length} {listasItem.length === 1 ? 'lista' : 'listas'} y sus candidatos</span><b>Desplegar +</b></summary>
                                  <div className="e27-party-lists-breakdown">
                                    <div className="e27-party-lists-stacked-bar" role="img" aria-label={`Distribución de votos entre ${listasItem.length} listas`}>
                                      {listasItem.map(lista => {
                                        const porcentajeInterno = item.votos > 0 ? lista.votos / item.votos * 100 : 0;
                                        return <span key={lista.lista_id} title={`${lista.nombre}: ${porcentajeInterno.toFixed(1)}%`} style={{width:`${Math.min(100,porcentajeInterno)}%`,background:lista.color || item.color}} />;
                                      })}
                                    </div>
                                    {listasItem.map(lista => {
                                      const porcentajeInterno = item.votos > 0 ? lista.votos / item.votos * 100 : 0;
                                      const listasActivasPartido = modalidadElectoral === 'paso'
                                        ? listasCatalogoPublico.filter(configurada => configurada.activo && configurada.partido_id === item.key)
                                        : [];
                                      const votosListasPartido = listasActivasPartido
                                        .map(configurada => ({ id: configurada.id, votos: listasItem.find(resultado => resultado.lista_id === configurada.id)?.votos || 0 }))
                                        .sort((a,b) => b.votos - a.votos);
                                      const listaLider = votosListasPartido[0];
                                      const listaSegunda = votosListasPartido[1];
                                      const listaGanadoraMatematica = modalidadElectoral === 'paso' && votosListasPartido.length > 1 &&
                                        listaLider?.votos > 0 && listaLider.votos > (listaSegunda?.votos || 0) + electoresPendientesAmbito
                                        ? listaLider.id : null;
                                      return <div className="e27-party-list-bar-row" key={lista.lista_id}>
                                        <div className="e27-party-list-bar-top">
                                          <span><i style={{background:lista.color || item.color}} />{lista.nombre}{lista.sigla ? ` · ${lista.sigla}` : ''}{lista.lista_id === listaGanadoraMatematica && <span className="e27-mathematical-winner e27-mathematical-winner-list" title="Ganadora matemática de la interna PASO" aria-label="Ganadora matemática de la interna PASO"><span aria-hidden="true">✓</span></span>}</span>
                                          <strong>{porcentajeInterno.toFixed(1)}%</strong>
                                        </div>
                                        <div className="e27-party-list-bar-track"><span style={{width:`${Math.min(100,porcentajeInterno)}%`,background:lista.color || item.color}} /></div>
                                        <div className="e27-party-list-bar-meta">
                                          <span>{numeroAR(lista.votos)} votos</span>
                                          <b>{lista.candidato || 'Candidatura no configurada'}</b>
                                        </div>
                                      </div>;
                                    })}
                                  </div>
                                </details>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    ) : <div className="e27-empty-state"><strong>{mapaPrincipal === 'mesas' && !mesaSeleccionadaPublica ? 'Seleccioná una mesa para ver el escrutinio' : 'Todavía no hay escrutinios publicados'}</strong><span>{mapaPrincipal === 'mesas' && !mesaSeleccionadaPublica ? 'Elegí una mesa en el panel territorial de la derecha.' : 'Los resultados aparecerán cuando se aprueben las cargas del ámbito seleccionado.'}</span></div>}
                  </>}
                </aside>
                <section className="e27-panel e27-dashboard-map">
                  {muestraSelectorVistaConcejales&&<div className="e27-council-view-switch" role="group" aria-label="Vista de Concejales"><button type="button" aria-pressed={vistaConcejales==='escrutinio'} className={vistaConcejales==='escrutinio'?'is-active':''} onClick={()=>setVistaConcejales('escrutinio')}>Escrutinio</button><button type="button" aria-pressed={vistaConcejales==='composicion'} className={vistaConcejales==='composicion'?'is-active':''} onClick={()=>setVistaConcejales('composicion')}>Composición de bancas</button></div>}
                  <div className="e27-panel-heading"><div><span className="e27-kicker">{muestraHemicicloConcejales?'REPRESENTACIÓN DEL CONCEJO DELIBERANTE':mapaPrincipal==='mesas'?'CONSULTA POR ESTABLECIMIENTO':'VISUALIZACIÓN TERRITORIAL'}</span><h3>{muestraHemicicloConcejales?'Composición del Concejo · 24 bancas':mapaPrincipal==='municipio'?'Total Matanza':mapaPrincipal==='circuitos'?'Circuitos electorales':mapaPrincipal==='colegios'?'Colegios electorales':'Selección de mesas'}</h3><p>{muestraHemicicloConcejales?'12 bancas permanecen en la composición actual y 12 se renuevan en esta elección.':mapaPrincipal==='mesas'?'Seleccioná el circuito y el colegio para ver sus mesas.':'Elegí el nivel territorial que querés consultar.'}</p></div>{!muestraHemicicloConcejales&&mapaPrincipal!=='mesas'&&<span className="e27-map-label">LA MATANZA</span>}</div>
                  {!muestraHemicicloConcejales&&<div className="e27-dashboard-map-controls" role="group" aria-label="Nivel territorial">
                    {([['municipio','Total Matanza'],['circuitos','Circuitos'],['colegios','Colegios'],['mesas','Mesas']] as const).map(([id,label])=><button type="button" key={id} aria-pressed={mapaPrincipal===id} className={mapaPrincipal===id?'is-active':''} onClick={()=>{setMapaPrincipal(id);setMesaCircuitoFiltro('');setMesaColegioFiltro('');setMesaSeleccionadaPublica('');if(id==='municipio'){setCircuitoResultadoSeleccionado('');setCircuitoSeleccionado('');setCircuitoMapaFiltro('');setColegioSeleccionadoPublico('');setColegioPoligonoSeleccionado('');}if(id==='circuitos'){setCircuitoResultadoSeleccionado('');setCircuitoSeleccionado('');setColegioSeleccionadoPublico('');setColegioPoligonoSeleccionado('');}if(id==='colegios'){setCircuitoMapaFiltro('');setColegioSeleccionadoPublico('');setColegioPoligonoSeleccionado('');}}}>{label}</button>)}
                  </div>}
                  {!muestraHemicicloConcejales&&mapaPrincipal==='circuitos'&&<div className="e27-territory-selectors">
                    <label className="e27-public-filter">Consultar circuito
                      <select value={circuitoResultadoSeleccionado} onChange={e=>{const codigo=e.target.value;setCircuitoResultadoSeleccionado(codigo);setCircuitoSeleccionado(codigo);}}>
                        <option value="">Total Matanza · todos los circuitos</option>
                        {CIRCUITOS_ELECTORALES.map(c=>{const codigo=normalizarCodigoCircuito(c);return <option key={codigo} value={codigo}>{etiquetaCircuito(codigo)}</option>;})}
                      </select>
                    </label>
                  </div>}
                  {!muestraHemicicloConcejales&&mapaPrincipal==='colegios'&&<div className="e27-territory-selectors">
                    <label className="e27-public-filter">Primero, seleccioná un circuito
                      <select value={circuitoMapaFiltro} onChange={e=>{setCircuitoMapaFiltro(e.target.value);setColegioSeleccionadoPublico('');setColegioPoligonoSeleccionado('');setBusquedaColegio('');}}>
                        <option value="">Total Matanza · todos los circuitos</option>
                        {CIRCUITOS_ELECTORALES.map(c=>{const codigo=normalizarCodigoCircuito(c);return <option key={codigo} value={codigo}>{etiquetaCircuito(codigo)}</option>;})}
                      </select>
                    </label>
                    <label className="e27-public-filter">Después, seleccioná un colegio
                      <select value={colegioSeleccionadoPublico} onChange={e=>{const colegio=colegiosDelFiltroTerritorial.find(c=>c.id===e.target.value);if(colegio)seleccionarColegioPublico(colegio);else{setColegioSeleccionadoPublico('');setColegioPoligonoSeleccionado('');}}}>
                        <option value="">Todos los colegios del ámbito</option>
                        {colegiosDelFiltroTerritorial.map(colegio=><option key={colegio.id} value={colegio.id}>{colegio.nombre}</option>)}
                      </select>
                    </label>
                  </div>}
                  {muestraHemicicloConcejales ? <div className="e27-council-preview">
                    <div className="e27-seat-summary"><div><small>BANCAS TOTALES</small><strong>24</strong></div><div><small>BANCAS EN RENOVACIÓN</small><strong>12</strong></div><div><small>BANCAS QUE PERMANECEN</small><strong>12</strong></div></div>
                    <div className="e27-hemicycle"><svg viewBox="0 0 360 205" role="img" aria-label="Composición de 24 bancas del Concejo Deliberante">{asientosConcejales.map((asiento,i)=>{const ang=Math.PI+(Math.PI*(i+.5)/24);return <circle key={i} cx={180+145*Math.cos(ang)} cy={176+145*Math.sin(ang)} r="7.5" fill={asiento.color} fillOpacity="1" stroke={asiento.color} strokeWidth={asiento.enJuego?2.4:1} strokeDasharray={asiento.enJuego?'2.5 1.8':'none'}><title>{asiento.etiqueta}{asiento.enJuego?' · en renovación':''}</title></circle>;})}<path d="M35 176 Q180 -12 325 176" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="2"/></svg></div>
                    <div className="e27-seat-marker-legend"><span><i className="is-current"/>Bancas que permanecen</span><span><i className="is-renewal"/>Bancas en renovación</span></div>
                    <div className="e27-seat-table e27-seat-table-2027"><div className="e27-seat-table-head"><span>FUERZA POLÍTICA</span><span>ACTUALES</span><span>EN JUEGO</span><span>CONSERVA</span><span>GANA</span><span>TOTAL FINAL</span></div>{resumenBancasConcejales.map(x=><div className="e27-seat-table-row" key={x.id}><span><i style={{background:x.color}}/>{x.nombre}</span><strong>{x.actuales}</strong><strong>{x.enJuego}</strong><strong>{x.conserva}</strong><strong>{x.gana===null?'—':x.gana>0?'+'+x.gana:'0'}</strong><strong>{x.total===null?'—':x.total}</strong></div>)}<div className="e27-seat-table-row is-total"><span><i style={{background:'#64748b'}}/>TOTAL</span><strong>24</strong><strong>12</strong><strong>12</strong><strong>{tieneDatosEscrutinioConcejales?'12':'—'}</strong><strong>{tieneDatosEscrutinioConcejales?'24':'—'}</strong></div></div>
                    <small className="e27-data-source">{tieneDatosEscrutinioConcejales ? 'Las 12 bancas que permanecen conservan su color; las otras 12 ya se reasignan según D’Hondt sobre ' + numeroAR(totalVotosConcejalesAmbito) + ' votos partidarios publicados. Avance: ' + numeroAR(mesasConEscrutinioConcejales) + ' de ' + numeroAR(mesasAmbitoConcejales.length) + ' mesas.' : 'Se muestran las 24 bancas actuales: 8 de UP y 4 de LLA permanecen; 7 de UP, 3 de LLA y 2 de Juntos están en renovación (círculos con borde discontinuo). Al publicarse el escrutinio, esas 12 bancas se reasignarán por D’Hondt.'}</small>
                  </div> : mapaPrincipal==='mesas' ? <div className="e27-mesa-selector-panel">
                    <div className="e27-mesa-filter-grid">
                      <label className="e27-public-filter">Circuito electoral
                        <select value={mesaCircuitoFiltro} onChange={e=>{setMesaCircuitoFiltro(e.target.value);setMesaColegioFiltro('');setMesaSeleccionadaPublica('');}}>
                          <option value="">Seleccionar circuito</option>
                          {CIRCUITOS_ELECTORALES.map(c=>{const codigo=normalizarCodigoCircuito(c);return <option key={codigo} value={codigo}>{etiquetaCircuito(codigo)}</option>;})}
                        </select>
                      </label>
                      <label className="e27-public-filter">Colegio electoral
                        <select value={mesaColegioFiltro} onChange={e=>{setMesaColegioFiltro(e.target.value);setMesaSeleccionadaPublica('');}} disabled={!mesaCircuitoFiltro}>
                          <option value="">Seleccionar colegio</option>
                          {colegiosPublicos.filter(c=>normalizarCodigoCircuito(String(c.circuito||''))===mesaCircuitoFiltro).map(c=><option key={c.id} value={c.id}>{c.nombre}</option>)}
                        </select>
                      </label>
                    </div>
                    {!mesaCircuitoFiltro ? <div className="e27-mesa-selector-empty">Primero seleccioná un circuito electoral.</div>
                    : !mesaColegioFiltro ? <div className="e27-mesa-selector-empty">Ahora seleccioná un colegio para ver las mesas disponibles.</div>
                    : <><div className="e27-mesa-selector-title"><strong>{colegiosPublicos.find(c=>c.id===mesaColegioFiltro)?.nombre||'Colegio seleccionado'}</strong><span>{mesasPublicas.filter(m=>m.colegio_id===mesaColegioFiltro).length} mesas</span></div>
                      <div className="e27-mesa-cards">{mesasPublicas.filter(m=>m.colegio_id===mesaColegioFiltro).sort((x,y)=>x.numero-y.numero).map(m=>{const dato=participacionPublicaPorMesa.get(m.id);const escrutinio=escrutinioPublicoPorMesa.get(m.id);const total=escrutinio?.partidos.reduce((n,p)=>n+p.votos,0)||0;const ganador=escrutinio?.partidos.slice().sort((a,b)=>b.votos-a.votos)[0];const pct=m.electores_habilitados?Math.min(100,(dato?.votantes||0)/Number(m.electores_habilitados)*100):0;return <button type="button" className={mesaSeleccionadaPublica===m.id?'is-selected':''} key={m.id} aria-pressed={mesaSeleccionadaPublica===m.id} onClick={()=>setMesaSeleccionadaPublica(m.id)}><span className="e27-mesa-card-label">MESA</span><strong>{m.numero}</strong><b>{escrutinio?numeroAR(total)+' votos':'Sin escrutinio'}</b><small>{ganador?<><i className="e27-mesa-winner-dot" style={{background:ganador.color}}/>{ganador.nombre} · {numeroAR(ganador.votos)} votos</>:pct.toFixed(1)+'% de participación · '+numeroAR(dato?.votantes||0)+' votantes'}</small></button>;})}</div>
                    </>}
                  </div> : <>
                    {mapaPrincipal==='municipio'&&<div className="e27-map-wrap e27-dashboard-map-wrap"><MapaMunicipal data={municipio} color={panelPublico==='participacion'?'#d8f3df':colorGanadorEscrutinio}/></div>}
                    {mapaPrincipal==='circuitos'&&<div className="e27-map-wrap e27-dashboard-map-wrap"><MapaCircuitos data={circuitosGeo} valores={panelPublico==='participacion'?participacionCircuitos:resultadosCircuitosDashboard} modo={panelPublico==='participacion'?'participacion':'resultados'} selectedCircuit={circuitoResultadoSeleccionado} onSeleccionarCircuito={codigo=>{seleccionarCircuito(codigo);setMapaPrincipal('circuitos');}}/></div>}
                    {mapaPrincipal==='colegios'&&<div className="e27-map-wrap e27-dashboard-map-wrap"><MapaColegios data={colegiosKmlTerritoriales} municipio={municipio} resultados={resultadosPorColegio} colegioSeleccionado={colegioPoligonoSeleccionado} onSeleccionar={nombre=>{seleccionarPoligonoColegio(nombre);setMapaPrincipal('colegios');}}/></div>}
                  </>}
                  {errorMunicipio&&<div className="e27-feedback e27-map-error">{errorMunicipio}</div>}
                </section>
              </div>
            </section>
          ) : vista === 'colegios' ? (
            <div
              className="e27-public-split e27-college-layout"
              style={{ alignItems: 'stretch' }}
            >
              <section
                className="e27-panel e27-public-map-panel"
                style={{
                  minWidth: 0,
                  minHeight: 'fit-content',
                  boxSizing: 'border-box',
                }}
              >
                <div className="e27-panel-heading e27-college-map-heading">
                  <div>
                    <span className="e27-kicker">CARTOGRAFÍA DE ESTABLECIMIENTOS</span>
                    <h2>Mapa de colegios</h2>
                    <p>Hacé clic directamente sobre el polígono de un colegio o elegilo en el panel lateral.</p>
                  </div>
                  <div style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: '7px',
                    flexShrink: 0,
                  }}>
                    <span className="e27-map-label">SOLO POLÍGONOS DE COLEGIOS</span>
                    <div style={{
                      background: '#ffffff',
                      border: '1px solid #b8ddeb',
                      borderRadius: '14px',
                      padding: '14px 16px',
                      minWidth: '154px',
                      minHeight: '116px',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      boxSizing: 'border-box',
                      boxShadow: '0 3px 10px rgba(20,70,100,0.08)',
                      textAlign: 'center',
                    }}>
                      <span style={{
                        display: 'block',
                        fontSize: '9px',
                        fontWeight: 800,
                        color: '#087f9f',
                        letterSpacing: '1px',
                      }}>
                        MESAS CERRADAS
                      </span>
                      <strong style={{
                        display: 'block',
                        fontSize: '32px',
                        lineHeight: 1.2,
                        color: '#087f9f',
                      }}>
                        {mesasDelColegio.length
                          ? `${porcentajeMesasEscrutadasColegio.toFixed(1)}%`
                          : '—'}
                      </strong>
                      <small style={{ color: '#526b7e', fontSize: '10px' }}>
                        {numeroAR(mesasColegioConEscrutinio)} de {numeroAR(mesasDelColegio.length)} mesas
                      </small>
                    </div>
                  </div>
                </div>
                <div className="e27-map-wrap e27-map-wrap-colleges"><MapaColegios data={colegiosKml} municipio={municipio} resultados={resultadosPorColegio} colegioSeleccionado={colegioPoligonoSeleccionado} onSeleccionar={seleccionarPoligonoColegio} /></div>
                <div className="e27-map-foot">{colegiosKml?.features.length ?? '—'} polígonos de establecimientos · La capa de circuitos está excluida</div>
                <div className="e27-college-map-legend">
                  <div className="e27-college-map-legend-parties">
                    <strong>Partido ganador por colegio</strong>
                    {partidos.filter((partido) => Object.values(resultadosPorColegio).some((resultado) => resultado.partido_id === partido.id)).map((partido) => (
                      <span key={partido.id}><i style={{ background: partido.color }} />{partido.nombre}</span>
                    ))}
                    {!Object.keys(resultadosPorColegio).length && <small>Los polígonos se colorearán cuando haya escrutinios publicados.</small>}
                  </div>
                  <small className="e27-college-map-strength">Color más claro = menor porcentaje · Color más intenso = mayor porcentaje</small>
                </div>
              </section>
              <aside
                className="e27-panel e27-public-summary-panel"
                style={{
                  height: '100%',
                  minHeight: 0,
                  maxHeight: 'none',
                  overflowY: 'auto',
                  alignSelf: 'stretch',
                  boxSizing: 'border-box',
                }}
              >
                <span className="e27-kicker">CONSULTA POR ESTABLECIMIENTO</span>
                <h2>Participación y escrutinio</h2>
                <div className="e27-school-search-block">
                  <label className="e27-public-filter" htmlFor="e27-buscar-colegio">Buscar establecimiento
                    <div className="e27-school-search-control">
                      <input
                        id="e27-buscar-colegio"
                        type="search"
                        value={busquedaColegio}
                        onChange={(e) => {
                          setBusquedaColegio(e.target.value);
                          setMostrarResultadosBusquedaColegio(true);
                        }}
                        onFocus={() => setMostrarResultadosBusquedaColegio(true)}
                        placeholder="Escribí el nombre del colegio…"
                        autoComplete="off"
                        aria-label="Buscar establecimiento por nombre o circuito"
                      />
                      {busquedaColegio && <button type="button" className="e27-school-search-clear" onClick={() => {
                        setBusquedaColegio('');
                        setMostrarResultadosBusquedaColegio(false);
                      }}>Limpiar</button>}
                    </div>
                  </label>
                  {mostrarResultadosBusquedaColegio && busquedaColegio.trim().length > 0 && (
                    <div className="e27-school-search-results" role="listbox" aria-label="Resultados de búsqueda de colegios">
                      {colegiosFiltradosPorBusqueda.length ? colegiosFiltradosPorBusqueda.map((colegio) => (
                        <button
                          type="button"
                          role="option"
                          aria-selected={colegio.id === colegioSeleccionadoPublico}
                          className="e27-school-search-option"
                          key={colegio.id}
                          onClick={() => seleccionarColegioPublico(colegio)}
                        >
                          <span>{colegio.nombre}</span>
                          <small>Circuito {colegio.circuito || '—'}</small>
                        </button>
                      )) : <div className="e27-school-search-empty">No encontramos establecimientos con esa búsqueda.</div>}
                    </div>
                  )}
                </div>
                <label className="e27-public-filter">Seleccionar colegio
                  <select value={colegioSeleccionadoPublico} onChange={(e) => {
                    const colegio = colegiosPublicos.find((item) => item.id === e.target.value);
                    if (colegio) seleccionarColegioPublico(colegio);
                    else {
                      setColegioSeleccionadoPublico('');
                      setColegioPoligonoSeleccionado('');
                      setBusquedaColegio('');
                    }
                  }}>
                    <option value="">Seleccionar colegio</option>
                    {colegiosPublicos.map((colegio) => <option key={colegio.id} value={colegio.id}>{colegio.nombre} · Circuito {colegio.circuito || '—'}</option>)}
                  </select>
                </label>
                {colegioPublicoActivo ? (
                  <>
                    {/* ENCABEZADO DEL ESTABLECIMIENTO */}
                    <div className="e27-selected-school">
                      <strong>{colegioPublicoActivo.nombre}</strong>
                      <span>Circuito {colegioPublicoActivo.circuito || '—'}</span>
                    </div>

                    {/* RESULTADOS PUBLICADOS: PARTIDOS, VOTOS EN BLANCO Y NULOS */}
                    <section className="e27-all-circuit-parties e27-college-party-results">
                      <div className="e27-party-results-heading">
                        <div>
                          <span className="e27-kicker">ESCRUTINIO PUBLICADO</span>
                          <h3>Distribución de votos escrutados</h3>
                        </div>
                        <small>{numeroAR(totalVotosEscrutadosColegio)} votos escrutados</small>
                      </div>

                      {totalVotosEscrutadosColegio > 0 ? (
                        <div className="e27-party-results-list">
                          {partidosColegio.map((partido) => {
                            const porcentaje = (partido.votos / totalVotosEscrutadosColegio) * 100;

                            return (
                              <article className="e27-party-result" key={partido.partido_id}>
                                <div className="e27-party-result-line">
                                  <span>
                                    <i style={{ background: partido.color }} />
                                    {partido.nombre}
                                  </span>
                                  <strong>{porcentaje.toFixed(1)}%</strong>
                                </div>
                                <div className="e27-party-result-track">
                                  <span
                                    style={{
                                      width: `${Math.min(100, porcentaje)}%`,
                                      background: partido.color,
                                    }}
                                  />
                                </div>
                                <small>{numeroAR(partido.votos)} votos</small>
                              </article>
                            );
                          })}

                          <article className="e27-party-result" key="votos-blancos-colegio">
                            <div className="e27-party-result-line">
                              <span>
                                <i style={{ background: '#64748b' }} />
                                Votos en blanco
                              </span>
                              <strong>
                                {(votosBlancosColegio / totalVotosEscrutadosColegio * 100).toFixed(1)}%
                              </strong>
                            </div>
                            <div className="e27-party-result-track">
                              <span
                                style={{
                                  width: `${Math.min(100, votosBlancosColegio / totalVotosEscrutadosColegio * 100)}%`,
                                  background: '#64748b',
                                }}
                              />
                            </div>
                            <small>{numeroAR(votosBlancosColegio)} votos</small>
                          </article>

                          <article className="e27-party-result" key="votos-nulos-colegio">
                            <div className="e27-party-result-line">
                              <span>
                                <i style={{ background: '#8b5cf6' }} />
                                Votos nulos
                              </span>
                              <strong>
                                {(votosNulosColegio / totalVotosEscrutadosColegio * 100).toFixed(1)}%
                              </strong>
                            </div>
                            <div className="e27-party-result-track">
                              <span
                                style={{
                                  width: `${Math.min(100, votosNulosColegio / totalVotosEscrutadosColegio * 100)}%`,
                                  background: '#8b5cf6',
                                }}
                              />
                            </div>
                            <small>{numeroAR(votosNulosColegio)} votos</small>
                          </article>
                        </div>
                      ) : (
                        <div className="e27-empty-state">
                          <strong>No hay escrutinios publicados</strong>
                          <span>
                            Los resultados aparecerán cuando se aprueben los escrutinios de las mesas.
                          </span>
                        </div>
                      )}
                    </section>

                    {/* ESTADÍSTICAS GENERALES DEL COLEGIO */}
                    <div
                      className="e27-public-mini-stats"
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        alignItems: 'stretch',
                        gap: '10px',
                      }}
                    >
                      <article style={{ minWidth: 0, minHeight: '76px', boxSizing: 'border-box' }}>
                        <small>MESAS DEL COLEGIO</small>
                        <strong>{numeroAR(mesasDelColegio.length)}</strong>
                      </article>
                      <article style={{ minWidth: 0, minHeight: '76px', boxSizing: 'border-box' }}>
                        <small>MESAS CON PARTICIPACIÓN</small>
                        <strong>
                          {numeroAR(mesasColegioConParticipacion)} / {numeroAR(mesasDelColegio.length)}
                        </strong>
                      </article>
                    </div>

                    {/* PARTICIPACIÓN DEL ESTABLECIMIENTO */}
                    <section className="e27-all-circuit-turnout">
                      <span className="e27-kicker">PARTICIPACIÓN GENERAL</span>
                      <div className="e27-big-turnout">
                        <strong>{habilitadosColegio ? `${porcentajeColegio.toFixed(1)}%` : '—'}</strong>
                        <span>del padrón habilitado votó</span>
                      </div>
                      <div className="e27-progress-track">
                        <span style={{ width: `${porcentajeColegio}%` }} />
                      </div>
                      <div className="e27-all-circuit-turnout-caption">
                        <b>{numeroAR(votantesColegio)} votantes registrados</b>
                        <span>sobre {numeroAR(habilitadosColegio)} electores habilitados</span>
                      </div>
                    </section>

                    {/* DETALLE INDIVIDUAL DE LAS MESAS */}
                    <div className="e27-mesa-public-list">
                      {mesasDelColegio.map((mesa) => {
                        const participacion = participacionPublicaPorMesa.get(mesa.id);
                        const porcentaje = Number(mesa.electores_habilitados || 0) > 0 && participacion
                          ? Math.min(
                              100,
                              participacion.votantes / Number(mesa.electores_habilitados) * 100,
                            )
                          : 0;
                        const escrutinio = escrutinioPublicoPorMesa.get(mesa.id);
                        const ganadorMesa = escrutinio?.partidos[0];

                        return (
                          <article className="e27-mesa-public-card" key={mesa.id}>
                            <div className="e27-mesa-public-top">
                              <strong>Mesa {mesa.numero}</strong>
                              <span>
                                {participacion
                                  ? `${Math.round(porcentaje)}% participación`
                                  : 'Sin participación publicada'}
                              </span>
                            </div>
                            <div className="e27-mesa-public-meta">
                              <small>
                                {numeroAR(participacion?.votantes || 0)} votantes ·{' '}
                                {numeroAR(Number(mesa.electores_habilitados || 0))} electores
                              </small>
                              <small>
                                {escrutinio
                                  ? `Escrutinio: ${ganadorMesa?.nombre || 'publicado'}`
                                  : 'Escrutinio pendiente'}
                              </small>
                            </div>
                            {escrutinio?.partidos?.length ? (
                              <div className="e27-mesa-party-line">
                                {escrutinio.partidos.map((partido) => (
                                  <span key={partido.partido_id}>
                                    <i style={{ background: partido.color }} />
                                    {partido.nombre}: <b>{numeroAR(partido.votos)}</b>
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </article>
                        );
                      })}

                      {!mesasDelColegio.length && (
                        <div className="e27-empty-state">
                          <strong>Este colegio todavía no tiene mesas activas</strong>
                          <span>Las mesas aparecerán cuando estén registradas en el sistema.</span>
                        </div>
                      )}
                    </div>
                  </>
                ) : colegioPoligonoSeleccionado ? (
                  <div className="e27-empty-state e27-polygon-unlinked-state">
                    <strong>{colegioPoligonoSeleccionado} · polígono seleccionado</strong>
                    <span>El mapa seleccionó este colegio, pero no se encontró un establecimiento activo con ese mismo nombre en Supabase. Para mostrar mesas, participación y resultados, hay que vincular este polígono con el registro del colegio.</span>
                  </div>
                ) : <div className="e27-empty-state"><strong>{colegiosPublicos.length ? 'Seleccioná un colegio' : 'No hay colegios disponibles'}</strong><span>Podés seleccionar un polígono del mapa o elegir un establecimiento en la lista para consultar cantidad y números de mesas, participación y resultados por partido.</span></div>}
                {errorDatosPublicos && <div className="e27-public-data-warning">{errorDatosPublicos}</div>}
              </aside>
            </div>
          ) : vista === 'participacion' ? (
            <div className="e27-public-split e27-participation-layout">
              <section className="e27-panel e27-public-map-panel">
                <div className="e27-panel-heading"><div><span className="e27-kicker">MAPA DE PARTICIPACIÓN · {circuitoSeleccionado ? etiquetaCircuito(circuitoSeleccionado).toUpperCase() : 'TOTAL MUNICIPAL'}</span><h2>{circuitoSeleccionado ? `Participación · ${etiquetaCircuito(circuitoSeleccionado)}` : 'Participación total en La Matanza'}</h2><p>La intensidad del verde representa el porcentaje de votantes registrado y publicado en cada circuito.</p></div><span className="e27-map-label">VERDE = PARTICIPACIÓN</span></div>
                <div className="e27-map-wrap e27-map-wrap-participation"><MapaCircuitos
                    data={circuitosGeo}
                    valores={participacionCircuitos}
                    modo="participacion"
                    selectedCircuit={circuitoSeleccionado}
                    onSeleccionarCircuito={seleccionarCircuito}
                  /></div>
                <div className="e27-legend"><span>0%</span><div className="e27-gradient green-gradient" /><span>100%</span></div>
              </section>
              <aside className="e27-panel e27-public-summary-panel">
                <span className="e27-kicker">SEGUIMIENTO DE PARTICIPACIÓN</span>
                <h2>{circuitoSeleccionado ? 'Consultar por circuito' : 'Participación total'}</h2>
                <label className="e27-public-filter">Ver participación
                  <select value={circuitoSeleccionado} onChange={(e) => seleccionarCircuito(e.target.value)}>
                    <option value="">Participación total</option>
                    {CIRCUITOS_ELECTORALES.map((codigo) => <option key={codigo} value={normalizarCodigoCircuito(codigo)}>{etiquetaCircuito(codigo)}</option>)}
                  </select>
                </label>
                {circuitoSeleccionado ? (
                  <>
                    <div className="e27-selected-school"><strong>{etiquetaCircuito(circuitoSeleccionado)}</strong><span>{colegiosDelCircuito.length} establecimientos activos</span></div>
                    <div className="e27-big-turnout"><strong>{habilitadosCircuito ? `${porcentajeCircuitoSeleccionado.toFixed(1)}%` : '—'}</strong><span>de participación del circuito</span></div>
                    <div className="e27-progress-track"><span style={{ width: `${porcentajeCircuitoSeleccionado}%` }} /></div>
                    <div className="e27-public-mini-stats">
                      <article><small>MESAS TOTALES</small><strong>{numeroAR(mesasDelCircuito.length)}</strong></article>
                      <article><small>MESAS CON PARTICIPACIÓN</small><strong>{numeroAR(mesasCircuitoConParticipacion)}</strong></article>
                      <article><small>VOTANTES REGISTRADOS</small><strong>{numeroAR(votantesCircuito)}</strong></article>
                      <article><small>ELECTORES HABILITADOS</small><strong>{numeroAR(habilitadosCircuito)}</strong></article>
                    </div>
                    <div className="e27-circuit-schools-list">
                      <div className="e27-party-results-heading"><div><span className="e27-kicker">DESGLOSE DEL CIRCUITO</span><h3>Mesas por establecimiento</h3></div></div>
                      {colegiosDelCircuito.map((colegio) => {
                        const mesasColegio = mesasDelCircuito.filter((mesa) => mesa.colegio_id === colegio.id);
                        const cargadas = mesasColegio.filter((mesa) => participacionPublicaPorMesa.has(mesa.id)).length;
                        return <article key={colegio.id}><strong>{colegio.nombre}</strong><span>{cargadas} de {mesasColegio.length} mesas con participación publicada</span></article>;
                      })}
                      {!colegiosDelCircuito.length && <div className="e27-empty-state"><strong>No hay establecimientos configurados para este circuito</strong><span>Se mostrarán aquí cuando existan colegios y mesas activos en Supabase.</span></div>}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="e27-selected-school"><strong>La Matanza · Total municipal</strong><span>{numeroAR(circuitosActivosMunicipio)} circuitos con establecimientos activos</span></div>
                    <div className="e27-big-turnout"><strong>{habilitadosMunicipio ? `${porcentajeMunicipio.toFixed(1)}%` : '—'}</strong><span>de participación sobre el padrón habilitado</span></div>
                    <div className="e27-progress-track"><span style={{ width: `${porcentajeMunicipio}%` }} /></div>
                    <div className="e27-public-mini-stats">
                      <article><small>ESTABLECIMIENTOS ACTIVOS</small><strong>{numeroAR(colegiosPublicos.length)}</strong></article>
                      <article><small>MESAS ACTIVAS</small><strong>{numeroAR(mesasActivasMunicipio.length)}</strong></article>
                      <article><small>MESAS CON PARTICIPACIÓN</small><strong>{numeroAR(mesasMunicipioConParticipacion)}</strong></article>
                      <article><small>ELECTORES HABILITADOS</small><strong>{numeroAR(habilitadosMunicipio)}</strong></article>
                    </div>
                    <div className="e27-map-caption">{numeroAR(votantesMunicipio)} votantes registrados en el total de mesas con participación publicada.</div>
                  </>
                )}
                {errorDatosPublicos && <div className="e27-public-data-warning">{errorDatosPublicos}</div>}
                {cargandoDatos && <div className="e27-map-caption">Actualizando datos publicados…</div>}
              </aside>
            </div>
          ) : (
            <div className="e27-public-split e27-circuit-results-layout">
              <section className="e27-panel e27-public-map-panel e27-circuit-results-map-panel">
               
<div className="e27-panel-heading e27-circuit-map-heading">
  <div>
    <span className="e27-kicker">MAPA DE RESULTADOS · 25 CIRCUITOS</span>
    <h2>Resultados territoriales</h2>
    <p>Vista general de todos los circuitos. Elegí uno para consultar su detalle y resaltar su ubicación en el mapa.</p>
  </div>

  <div style={{
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: '8px',
    flexShrink: 0
  }}>
    <span className="e27-map-label">
      BORDE DORADO = SELECCIÓN
    </span>

    <div style={{
      background: '#ffffff',
      border: '1px solid #b8ddeb',
      borderRadius: '14px',
      padding: '12px 16px',
      minWidth: '145px',
      boxShadow: '0 3px 10px rgba(20,70,100,0.08)',
      textAlign: 'center'
    }}>
      <span style={{
        display: 'block',
        fontSize: '10px',
        fontWeight: 800,
        color: '#087f9f',
        letterSpacing: '1px'
      }}>
        MESAS CERRADAS
      </span>

      <strong style={{
        display: 'block',
        fontSize: '30px',
        lineHeight: 1.2,
        color: '#087f9f'
      }}>
        {porcentajeMesasCerradasMunicipio.toFixed(1)}%
      </strong>

      <small style={{
        color: '#526b7e',
        fontSize: '11px'
      }}>
        {numeroAR(mesasMunicipioConEscrutinio)} de {numeroAR(mesasActivasMunicipio.length)} mesas
      </small>
    </div>
  </div>
</div>

                <div className="e27-year-switch" role="group" aria-label="Año del mapa de escrutinio">
                  <button type="button" className={mapaEscrutinioAnio === '2025' ? 'active' : ''} onClick={() => setMapaEscrutinioAnio('2025')} aria-pressed={mapaEscrutinioAnio === '2025'}>2025</button>
                  <button type="button" className={mapaEscrutinioAnio === '2027' ? 'active' : ''} onClick={() => setMapaEscrutinioAnio('2027')} aria-pressed={mapaEscrutinioAnio === '2027'}>2027</button>
                </div>
                <div className="e27-map-wrap e27-map-wrap-circuit-results">
                  <MapaCircuitos
                    data={circuitosGeo}
                    valores={mapaEscrutinioAnio === '2025' ? resultadosCircuitos2025 : resultadosCircuitos}
                    modo="resultados"
                    selectedCircuit={circuitoResultadoSeleccionado}
                    onSeleccionarCircuito={seleccionarCircuito}
                  />
                </div>
                <div className="e27-party-legend">
                  {partidos.map((partido) => <span key={partido.id}><i style={{ background: partido.color }} />{partido.nombre}</span>)}
                </div>
                {mapaEscrutinioAnio === '2027' && !Object.keys(resultadosCircuitos).length && <div className="e27-map-caption">Todavía no hay escrutinios publicados. Al aprobarse las cargas, los circuitos se colorearán según los votos de cada partido.</div>}
                {errorDatosPublicos && <div className="e27-public-data-warning">{errorDatosPublicos}</div>}
              </section>

              <aside className={`e27-panel e27-public-summary-panel e27-circuit-results-summary ${circuitoResultadoSeleccionado ? 'has-selected-circuit' : 'has-all-circuits'}`}>
                <span className="e27-kicker">CONSULTA DE RESULTADOS TERRITORIALES</span>
                <h2>{circuitoResultadoSeleccionado ? etiquetaCircuito(circuitoResultadoSeleccionado) : 'Resumen municipal · Todos los circuitos'}</h2>
                <label className="e27-public-filter">Seleccionar circuito electoral
                  <select
                    value={circuitoResultadoSeleccionado}
                    onChange={(e) => seleccionarCircuito(e.target.value)}
                  >
                    <option value="">Todos los circuitos · Total municipal</option>
                    {CIRCUITOS_ELECTORALES.map((codigo) => <option key={codigo} value={normalizarCodigoCircuito(codigo)}>{etiquetaCircuito(codigo)}</option>)}
                  </select>
                </label>

                {circuitoResultadoSeleccionado ? (
                  <>
                    <div className="e27-selected-school">
                      <strong>{etiquetaCircuito(circuitoResultadoSeleccionado)}</strong>
                      <span>{numeroAR(colegiosCircuitoResultados.length)} establecimientos activos</span>
                    </div>

                    <div className="e27-circuit-vote-total">
                      <span>{mapaEscrutinioAnio === '2025' ? 'VOTOS REGISTRADOS · ELECCIÓN 2025' : 'SUMA TOTAL DE VOTOS ESCRUTADOS'}</span>
                      <strong>{mapaEscrutinioAnio === '2025' ? numeroAR(partidosCircuito2025.reduce((s, p) => s + p.votos, 0)) : numeroAR(totalVotosEscrutadosCircuito)}</strong>
                      <small>{mapaEscrutinioAnio === '2025' ? 'Votos registrados de los tres partidos' : 'Partidos + votos en blanco + votos nulos'}</small>
                    </div>

                    <div className="e27-party-results-heading e27-circuit-party-heading">
                      <div><span className="e27-kicker">ESCRUTINIO PUBLICADO</span><h3>Distribución de votos escrutados</h3></div>
                      <small>{mapaEscrutinioAnio === '2025' ? 'Resultados históricos por partido' : `${numeroAR(totalVotosEscrutadosCircuito)} votos escrutados`}</small>
                    </div>
                    {mapaEscrutinioAnio === '2025' ? (
                      partidosCircuito2025.length ? (
                        <div className="e27-party-results-list">
                          {partidosCircuito2025.map((item) => (
                            <article className="e27-party-result" key={item.id}>
                              <div className="e27-party-result-line">
                                <span><i style={{ background: item.partido_color }} />{item.partido_nombre}</span>
                                <strong>{Number(item.porcentaje).toFixed(2)}%</strong>
                              </div>
                              <div className="e27-party-result-track"><span style={{ width: `${Math.min(100, Number(item.porcentaje))}%`, background: item.partido_color }} /></div>
                              <small>{numeroAR(item.votos)} votos</small>
                            </article>
                          ))}
                        </div>
                      ) : <div className="e27-empty-state e27-circuit-empty-results"><strong>Sin datos históricos verificados</strong><span>No hay resultados de 2025 cargados para este circuito.</span></div>
                    ) : resultadosVotosCircuito.length ? (
                      <div className="e27-party-results-list">
                        {resultadosVotosCircuito.map((item) => {
                          const esEspecial = ['votos-blancos', 'votos-nulos'].includes(item.key);
                          const porcentaje = esEspecial
                            ? (totalVotosEscrutadosCircuito > 0 ? item.votos / totalVotosEscrutadosCircuito * 100 : 0)
                            : (totalVotosPartidosCircuito > 0 ? item.votos / totalVotosPartidosCircuito * 100 : 0);
                          const clave = claveComparativaElectoral(item.nombre, item.key);
                          const historico = filasComparacion2025.find((fila) =>
                            claveComparativaElectoral(fila.partido_nombre, fila.espacio_clave) === clave
                          );
                          const variacion = variacionPuntosPorcentuales(porcentaje, historico);
                          return (
                            <article className="e27-party-result" key={item.key}>
                              <div className="e27-party-result-line">
                                <span><i style={{ background: item.color }} />{item.nombre}</span>
                                <strong>{porcentaje.toFixed(1)}%</strong>
                              </div>
                              <div className="e27-party-result-track"><span style={{ width: `${Math.min(100, porcentaje)}%`, background: item.color }} /></div>
                              <div className="e27-party-result-meta">
                                <small>{numeroAR(item.votos)} votos</small>
                                {variacion !== null && (
                                  <span className={`e27-variation-pill ${variacion >= 0 ? 'is-up' : 'is-down'}`}>
                                    {variacion > 0.049 ? '▲' : variacion < -0.049 ? '▼' : '●'} {etiquetaVariacionPp(variacion)}
                                  </span>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="e27-empty-state e27-circuit-empty-results">
                        <strong>No hay escrutinios publicados en este circuito</strong>
                        <span>Los resultados aparecerán cuando se aprueben los escrutinios de sus mesas.</span>
                      </div>
                    )}

                    {mapaEscrutinioAnio === '2027' && (
                    <div className="e27-circuit-turnout-block">
                      <div className="e27-circuit-turnout-number">
                        <strong>{habilitadosCircuitoResultado > 0 ? `${Math.round(porcentajeParticipacionCircuitoResultado)}%` : '—'}</strong>
                        <span>participación sobre electores habilitados</span>
                      </div>
                      <div className="e27-progress-track"><span style={{ width: `${porcentajeParticipacionCircuitoResultado}%` }} /></div>
                      <div className="e27-circuit-turnout-caption">
                        <b>{numeroAR(votantesCircuitoResultado)} personas votaron</b>
                        <span>de {numeroAR(habilitadosCircuitoResultado)} electores habilitados</span>
                      </div>
                    </div>
                    )}

                    {mapaEscrutinioAnio === '2027' && (
                    <>
                      <div className="e27-public-mini-stats e27-circuit-result-stats">
                        <article><small>MESAS CONFIGURADAS</small><strong>{numeroAR(mesasCircuitoResultados.length)}</strong></article>
                        <article><small>MESAS CON ESCRUTINIO</small><strong>{numeroAR(mesasCircuitoConEscrutinio)}</strong></article>
                        <article><small>MESAS CON PARTICIPACIÓN</small><strong>{numeroAR(mesasCircuitoConParticipacionResultado)}</strong></article>
                        <article><small>ESTABLECIMIENTOS</small><strong>{numeroAR(colegiosCircuitoResultados.length)}</strong></article>
                      </div>

                      <div className="e27-selected-circuit-closure">
                      <div className="e27-closure-heading">
                        <div><span className="e27-kicker">CIERRE DE MESAS</span><h3>Avance del escrutinio</h3></div>
                        <strong>{mesasCircuitoResultados.length ? `${(mesasCircuitoConEscrutinio / mesasCircuitoResultados.length * 100).toFixed(1)}%` : '—'}</strong>
                      </div>
                      <div className="e27-progress-track e27-closure-total-track">
                        <span style={{ width: `${mesasCircuitoResultados.length ? (mesasCircuitoConEscrutinio / mesasCircuitoResultados.length * 100) : 0}%` }} />
                      </div>
                      <p>{numeroAR(mesasCircuitoConEscrutinio)} de {numeroAR(mesasCircuitoResultados.length)} mesas con escrutinio publicado.</p>
                    </div>
                    </>
                    )}


                  </>
                ) : (
                  <div className="e27-all-circuits-dashboard">
                    <div className="e27-selected-school">
                      <strong>La Matanza · Total municipal</strong>
                      <span>{numeroAR(circuitosActivosMunicipio)} circuitos con establecimientos activos · Vista consolidada</span>
                    </div>

                    <section className="e27-all-circuit-parties">
                      <div className="e27-party-results-heading e27-circuit-party-heading">
                        <div>
                          <span className="e27-kicker">ESCRUTINIO PUBLICADO</span>
                          <h3>Distribución de votos escrutados</h3>
                        </div>
                        <small>{mapaEscrutinioAnio === '2025' ? `${numeroAR(totalVotosMunicipio2025)} votos registrados · 2025` : `${numeroAR(totalVotosEscrutadosMunicipio)} votos escrutados`}</small>
                      </div>
                      {mapaEscrutinioAnio === '2025' ? (
                        partidosMunicipio2025.length ? (
                          <div className="e27-party-results-list">
                            {partidosMunicipio2025.map((item) => (
                              <article className="e27-party-result" key={item.id}>
                                <div className="e27-party-result-line">
                                  <span><i style={{ background: item.partido_color }} />{item.partido_nombre}</span>
                                  <strong>{Number(item.porcentaje).toFixed(2)}%</strong>
                                </div>
                                <div className="e27-party-result-track"><span style={{ width: `${Math.min(100, Number(item.porcentaje))}%`, background: item.partido_color }} /></div>
                                <small>{numeroAR(item.votos)} votos</small>
                              </article>
                            ))}
                          </div>
                        ) : <div className="e27-empty-state"><strong>Sin datos históricos municipales</strong><span>No hay resultados generales de 2025 cargados.</span></div>
                      ) : resultadosVotosMunicipio.length ? (
                        <div className="e27-party-results-list">
                          {resultadosVotosMunicipio.map((item) => {
                            const esEspecial = ['votos-blancos', 'votos-nulos'].includes(item.key);
                            const porcentaje = esEspecial
                              ? (totalVotosEscrutadosMunicipio > 0 ? item.votos / totalVotosEscrutadosMunicipio * 100 : 0)
                              : (totalVotosMunicipio > 0 ? item.votos / totalVotosMunicipio * 100 : 0);
                            const clave = claveComparativaElectoral(item.nombre, item.key);
                            const historico = filasComparacion2025.find((fila) =>
                              claveComparativaElectoral(fila.partido_nombre, fila.espacio_clave) === clave
                            );
                            const variacion = variacionPuntosPorcentuales(porcentaje, historico);
                            return (
                              <article className="e27-party-result" key={item.key}>
                                <div className="e27-party-result-line"><span><i style={{ background: item.color }} />{item.nombre}</span><strong>{porcentaje.toFixed(1)}%</strong></div>
                                <div className="e27-party-result-track"><span style={{ width: `${Math.min(100, porcentaje)}%`, background: item.color }} /></div>
                                <div className="e27-party-result-meta">
                                  <small>{numeroAR(item.votos)} votos</small>
                                  {variacion !== null && (
                                    <span className={`e27-variation-pill ${variacion >= 0 ? 'is-up' : 'is-down'}`}>
                                      {variacion > 0.049 ? '▲' : variacion < -0.049 ? '▼' : '●'} {etiquetaVariacionPp(variacion)}
                                    </span>
                                  )}
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      ) : <div className="e27-empty-state"><strong>Todavía no hay escrutinios publicados</strong><span>Los resultados aparecerán cuando se aprueben las cargas de las mesas.</span></div>}
                    </section>

                    <section className="e27-all-circuit-turnout">
                      <span className="e27-kicker">PARTICIPACIÓN GENERAL</span>
                      <div className="e27-big-turnout">
                        <strong>{habilitadosMunicipio > 0 ? `${porcentajeMunicipio.toFixed(1)}%` : '—'}</strong>
                        <span>del padrón habilitado votó</span>
                      </div>
                      <div className="e27-progress-track">
                        <span style={{ width: `${porcentajeMunicipio}%` }} />
                      </div>
                      <div className="e27-all-circuit-turnout-caption">
                        <b>{numeroAR(votantesMunicipio)} votantes registrados</b>
                        <span>sobre {numeroAR(habilitadosMunicipio)} electores habilitados</span>
                      </div>
                    </section>

                    <div className="e27-public-mini-stats e27-all-circuit-stats">
                      <article><small>MESAS ACTIVAS</small><strong>{numeroAR(mesasActivasMunicipio.length)}</strong></article>
                      <article><small>MESAS CON PARTICIPACIÓN</small><strong>{numeroAR(mesasMunicipioConParticipacion)} / {numeroAR(mesasActivasMunicipio.length)}</strong></article>
                      <article><small>MESAS CERRADAS</small><strong>{numeroAR(mesasMunicipioConEscrutinio)} / {numeroAR(mesasActivasMunicipio.length)}</strong></article>
                      <article><small>ESTABLECIMIENTOS</small><strong>{numeroAR(colegiosPublicos.length)}</strong></article>
                    </div>

                    <section className="e27-closure-section">
                      <div className="e27-closure-heading">
                        <div>
                          <span className="e27-kicker">AVANCE DEL ESCRUTINIO</span>
                          <h3>Porcentaje de mesas cerradas</h3>
                        </div>
                        <strong>{porcentajeMesasCerradasMunicipio.toFixed(1)}%</strong>
                      </div>
                      <div className="e27-progress-track e27-closure-total-track">
                        <span style={{ width: `${porcentajeMesasCerradasMunicipio}%` }} />
                      </div>
                      <p>{numeroAR(mesasMunicipioConEscrutinio)} de {numeroAR(mesasActivasMunicipio.length)} mesas tienen escrutinio publicado y aprobado.</p>

                      <div className="e27-circuit-closure-grid">
                        {avanceCierrePorCircuito.map((item) => (
                          <article className="e27-circuit-closure-card" key={item.codigo}>
                            <div className="e27-circuit-closure-top">
                              <strong>Circuito {item.codigo}</strong>
                              <b>{item.porcentaje.toFixed(0)}%</b>
                            </div>
                            <div className="e27-circuit-closure-track" role="progressbar" aria-label={`Avance del circuito ${item.codigo}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(item.porcentaje)}>
                              <span style={{ width: `${Math.max(0, Math.min(100, item.porcentaje))}%` }} />
                            </div>
                            <div className="e27-circuit-closure-scale"><span>0</span><span>100</span></div>
                            <small>
                              {item.total
                                ? `${item.cerradas} de ${item.total} mesas cerradas`
                                : '0 de 0 mesas · Sin mesas configuradas'}
                            </small>
                          </article>
                        ))}
                      </div>
                    </section>


                  </div>
                )}
                {errorDatosPublicos && <div className="e27-public-data-warning">{errorDatosPublicos}</div>}
                {cargandoDatos && <div className="e27-map-caption">Actualizando información electoral publicada…</div>}
              </aside>
            </div>
          )}
        </>
      ) : (
        <div className="e27-private">
          <div className="e27-private-heading">
            <div><span className="e27-kicker">PANEL DE GESTIÓN</span><h2>Hola, {perfil.nombre || 'Responsable de Escuela'}</h2></div>
            <span className="e27-role-chip">{perfil.rol === 'administrador_general' ? 'ADMINISTRADOR GENERAL' : 'RESPONSABLE DE ESCUELA'}</span>
          </div>

          {perfil.rol === 'administrador_general' ? (
            <div className="e27-admin-area">
              {seccionAdmin === 'inicio' ? (
                <>
                  <section className="e27-admin-dashboard e27-operations-dashboard">
                    <div className="e27-admin-dashboard-heading e27-operations-heading">
                      <div><span className="e27-kicker">ADMINISTRACIÓN CENTRAL</span><h2>Panel de Administración</h2><p>Gestión integral del escrutinio – La Matanza</p></div>
                      <div className="e27-operations-heading-right"><span className="e27-election-active"><small>Elección activa</small><strong>Generales 2027</strong><em>● En preparación</em></span><span className="e27-admin-dashboard-tag">PANEL ADMINISTRADOR</span></div>
                    </div>
                    <div className="e27-admin-workspace e27-operations-workspace">
                      <nav className="e27-admin-sidebar e27-operations-sidebar" aria-label="Menú de administración">
                        <div className="e27-operations-brand"><strong>Observatorio<br/>La Matanza</strong><small>Centro de Operaciones Electoral</small></div>
                        <span className="e27-admin-sidebar-label">GESTIÓN ELECTORAL</span>
                        <button type="button" className="is-current" onClick={() => setSeccionAdmin('inicio')}><span>⌂</span><strong>Inicio / Resumen</strong></button>
                        <button type="button" onClick={() => setSeccionAdmin('partidos')}><span>▱</span><strong>Partidos y Listas</strong><b>›</b></button>
                        <button type="button" onClick={() => setSeccionAdmin('usuarios')}><span>♙</span><strong>Usuarios y Roles</strong><b>›</b></button>
                        <button type="button" onClick={() => setSeccionAdmin('colegios-mesas')}><span>▦</span><strong>Colegios y Mesas</strong><b>›</b></button>
                        <span className="e27-admin-sidebar-label">ESCRUTINIO</span>
                        <button type="button" onClick={() => {setSeccionAdmin('escrutinio');setPestanaEscrutinio('pendientes');void cargarReportesAdmin();}}><span>▤</span><strong>Reportes de Mesas</strong><b className="e27-sidebar-count">{reportes.length}</b></button>
                        <button type="button" onClick={() => {setSeccionAdmin('escrutinio');setPestanaEscrutinio('publicados');}}><span>▥</span><strong>Escrutinio Publicado</strong></button>
                        <button type="button" onClick={() => {setSeccionAdmin('escrutinio');setPestanaEscrutinio('publicados');}}><span>◷</span><strong>Participación</strong></button>
                        <button type="button" onClick={() => {setSeccionAdmin('escrutinio');setPestanaEscrutinio('publicados');}}><span>♜</span><strong>Resultados</strong></button>
                        <span className="e27-admin-sidebar-label">CONFIGURACIÓN</span>
                        <button type="button" onClick={() => setSeccionAdmin('colegios-mesas')}><span>⌖</span><strong>Circuitos</strong></button>
                        <button type="button" onClick={() => setSeccionAdmin('partidos')}><span>⚙</span><strong>Parámetros generales</strong></button>
                        <button type="button" onClick={() => setSeccionAdmin('usuarios')}><span>▧</span><strong>Auditoría y accesos</strong></button>
                      </nav>
                      <div className="e27-admin-workspace-main e27-operations-main">
                        {(() => {
                          const votantes = Object.values(participacionCircuitos).reduce((sum,d) => sum + Number(d.votantes || 0),0);
                          const habilitados = mesasPublicas.reduce((sum,mesa) => sum + Number(mesa.electores_habilitados || 0),0);
                          const porcentajeParticipacion = habilitados ? votantes / habilitados * 100 : 0;
                          const actualizacionesPendientes = reportes.map((r:any) => ({
                            id:`pendiente-${r.tipo}-${r.id}`, tipo:r.tipo, colegio:r.colegio || 'Colegio sin identificar',
                            circuito:r.circuito || '—', mesa:r.mesa ?? '—', creado_en:r.creado_en,
                            estado:'Pendiente de revisión', detalle:r.tipo==='participacion'
                              ? `${numeroAR(r.franjas?.[r.franjas.length-1]?.votantes || 0)} votantes informados`
                              : `Escrutinio recibido · ${numeroAR(r.totalVotos || 0)} votos`
                          }));
                          const obtenerMesaRelacionada=(reporte:any)=>{
                            const rel=Array.isArray(reporte.elecciones_mesas)?reporte.elecciones_mesas[0]:reporte.elecciones_mesas;
                            const colegioRel=rel?.elecciones_colegios;
                            const colegio=Array.isArray(colegioRel)?colegioRel[0]:colegioRel;
                            return {mesa:rel?.numero ?? '—',colegio:colegio?.nombre || 'Colegio sin identificar',circuito:colegio?.circuito || '—'};
                          };
                          const actualizacionesPublicadas=[
                            ...reportesParticipacionPublicos.map((r:any)=>{const m=obtenerMesaRelacionada(r);const franjas=[...(r.elecciones_participacion_franjas||[])].sort((a:any,b:any)=>String(b.hora).localeCompare(String(a.hora)));const ultima=franjas[0];return {id:`publicada-part-${r.id}`,tipo:'participacion',...m,creado_en:r.creado_en,estado:'Publicado',detalle:`${numeroAR(ultima?.votantes || 0)} votantes · último registro ${ultima?.hora || '—'}`};}),
                            ...reportesEscrutinioPublicos.map((r:any)=>{const m=obtenerMesaRelacionada(r);return {id:`publicada-esc-${r.id}`,tipo:'escrutinio',...m,creado_en:r.creado_en,estado:'Publicado',detalle:'Escrutinio aprobado y publicado'};})
                          ];
                          const actualizaciones=[...actualizacionesPendientes,...actualizacionesPublicadas]
                            .sort((a:any,b:any)=>new Date(b.creado_en || 0).getTime()-new Date(a.creado_en || 0).getTime()).slice(0,15);
                          return <>
                            <div className="e27-operations-kpis e27-admin-home-kpis">
                              <article className="e27-operations-kpi kpi-electors"><span>♙</span><div><small>ELECTORES HABILITADOS</small><strong>{numeroAR(habilitados)}</strong><em>Según las mesas activas</em></div></article>
                              <article className="e27-operations-kpi kpi-sync"><span>◷</span><div><small>ÚLTIMA ACTUALIZACIÓN</small><strong>{ultimaActualizacion ? ultimaActualizacion.toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit',second:'2-digit'}) : '—'}</strong><em>{actualizandoDatos ? 'Sincronizando…' : 'Actualización automática'}</em></div></article>
                              <article className="e27-operations-kpi kpi-turnout"><span>♟</span><div><small>PARTICIPACIÓN TOTAL</small><strong>{habilitados ? porcentajeParticipacion.toFixed(1)+'%' : '—'}</strong><em>{numeroAR(votantes)} de {numeroAR(habilitados)} electores</em></div></article>
                              <article className="e27-operations-kpi kpi-pending"><span>◷</span><div><small>REPORTES PENDIENTES</small><strong>{numeroAR(reportes.length)}</strong><em>Para revisar y aprobar</em></div></article>
                            </div>
                            <section className="e27-operations-card e27-admin-live-feed">
                              <div className="e27-operations-card-heading">
                                <div><h3>↻ Últimas actualizaciones de las mesas</h3><p>Movimientos recientes de participación y escrutinio.</p></div>
                                <div className="e27-live-feed-actions"><span className="e27-live-indicator"><i/> EN VIVO</span><button type="button" onClick={() => {setSeccionAdmin('escrutinio');setPestanaEscrutinio('pendientes');void cargarReportesAdmin();}}>Ver reportes →</button></div>
                              </div>
                              {actualizaciones.length ? <div className="e27-live-feed-list">{actualizaciones.map((item:any)=>(
                                <article className="e27-live-feed-item" key={item.id}>
                                  <span className={`e27-live-feed-icon ${item.tipo==='participacion'?'is-turnout':'is-scrutiny'}`}>{item.tipo==='participacion'?'♟':'▤'}</span>
                                  <div className="e27-live-feed-copy"><strong>{item.colegio} · Mesa {item.mesa}</strong><small>Circuito {item.circuito} · {item.tipo==='participacion'?'Participación':'Escrutinio'}</small><span>{item.detalle}</span></div>
                                  <div className="e27-live-feed-meta"><b className={item.estado==='Publicado'?'is-published':'is-pending'}>{item.estado}</b><time>{item.creado_en ? new Date(item.creado_en).toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'}) : 'Hora no disponible'}</time></div>
                                </article>
                              ))}</div> : <div className="e27-operations-empty e27-live-feed-empty">Todavía no hay actualizaciones de mesas. Cuando un responsable envíe un reporte, aparecerá automáticamente en este panel.</div>}
                            </section>
                            <section className="e27-operations-quick">
                              <div className="e27-operations-card-heading"><h3>ϟ Accesos rápidos</h3><span>Tareas frecuentes de administración</span></div>
                              <div className="e27-quick-grid">
                                <button onClick={() => setSeccionAdmin('responsables')}><span>♙+</span><strong>Crear usuario</strong></button>
                                <button onClick={() => setSeccionAdmin('colegios')}><span>⌂+</span><strong>Nuevo colegio</strong></button>
                                <button onClick={() => setSeccionAdmin('colegios-mesas')}><span>▤+</span><strong>Nueva mesa</strong></button>
                                <button onClick={() => setSeccionAdmin('partidos')}><span>⚑</span><strong>Cargar partido</strong></button>
                                <button onClick={() => setSeccionAdmin('partidos')}><span>▱+</span><strong>Agregar lista</strong></button>
                                <button onClick={() => {setSeccionAdmin('escrutinio');setPestanaEscrutinio('pendientes');void cargarReportesAdmin();}}><span>▤+</span><strong>Revisar reportes</strong></button>
                              </div>
                            </section>
                          </>;
                        })()}
                      </div>
                    </div>
                  </section>
                </>
              ) : (
                <>
                  <div className="e27-panel-heading"><div><span className="e27-kicker">ADMINISTRACIÓN CENTRAL</span><h2>{seccionAdmin === 'responsables' ? 'Alta de responsables de escuela' : seccionAdmin === 'usuarios' ? 'Administrar usuarios' : seccionAdmin === 'colegios' ? 'Administrar colegios' : seccionAdmin === 'colegios-mesas' ? 'Colegios - Mesas' : seccionAdmin === 'partidos' ? 'Alta de partidos políticos' : 'Registro de escrutinio'}</h2><p>{seccionAdmin === 'responsables' ? 'Creá cuentas, definí una contraseña inicial y asigná establecimientos.' : seccionAdmin === 'usuarios' ? 'Consultá las cuentas creadas, modificá sus contraseñas y ajustá las mesas de cada establecimiento asignado.' : seccionAdmin === 'colegios' ? 'Revisá los establecimientos registrados y corregí su nombre visible sin alterar su circuito ni sus mesas.' : seccionAdmin === 'colegios-mesas' ? 'Controlá qué colegios tienen responsables y revisá cada mesa registrada, incluso las inactivas o duplicadas.' : seccionAdmin === 'partidos' ? 'Configuración de los partidos que participarán en el escrutinio.' : 'Gestión de la carga, revisión y publicación de resultados.'}</p></div><button type="button" className="e27-white-button e27-white-button-outline" onClick={() => setSeccionAdmin('inicio')}>← Volver al menú</button></div>
                  {mensaje && <div className="e27-feedback">{mensaje}</div>}
                  {seccionAdmin === 'colegios-mesas' && (
                    <section className="e27-panel e27-college-mesas-audit">
                      <div className="e27-college-admin-intro">
                        <div><span className="e27-kicker">CONTROL DE INFRAESTRUCTURA ELECTORAL</span><h3>Directorio de colegios y mesas</h3><p>Consultá las asignaciones de responsables y verificá la cantidad real de mesas guardadas en la base de datos. No se modifica ni elimina ningún registro desde esta pantalla.</p></div>
                        <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => void cargarColegiosMesasAdmin()} disabled={cargandoDirectorioAdmin}>{cargandoDirectorioAdmin ? 'Actualizando…' : '↻ Actualizar datos'}</button>
                      </div>
                      <section className="e27-reset-data-panel">
                        <div><span className="e27-kicker">HERRAMIENTAS DE CONTROL</span><h3>Restablecer información electoral</h3><p>Volvé a cero la participación, los votos, horarios y actas de un colegio, conservando su registro, mesas, numeración, electores habilitados y responsables.</p></div>
                        <div className="e27-reset-data-controls">
                          <label>Seleccionar colegio
                            <select value={colegioParaRestablecerId} onChange={e=>setColegioParaRestablecerId(e.target.value)}>
                              <option value="">Elegir establecimiento…</option>
                              {directorioColegiosAdmin.filter(c=>c.activo).sort((a,b)=>a.nombre.localeCompare(b.nombre,'es')).map(c=><option key={c.id} value={c.id}>{c.nombre} · Circuito {c.circuito||'—'}</option>)}
                            </select>
                          </label>
                          <button type="button" className="e27-white-button e27-reset-school-button" disabled={!colegioParaRestablecerId || guardandoConfiguracionColegio===colegioParaRestablecerId} onClick={()=>{const colegio=directorioColegiosAdmin.find(c=>c.id===colegioParaRestablecerId);if(colegio)void resetearDatosColegio(colegio as Colegio);}}>
                            {guardandoConfiguracionColegio===colegioParaRestablecerId?'Restableciendo…':'↻ Restablecer colegio a cero'}
                          </button>
                        </div>
                      </section>
                      <div className="e27-college-mesas-summary">
                        <article><strong>{directorioColegiosAdmin.filter(c => c.activo).length}</strong><span>Colegios activos</span></article>
                        <article><strong>{Object.keys(responsablesPorColegioAdmin).length}</strong><span>Colegios con responsable activo</span></article>
                        <article><strong>{directorioMesasAdmin.filter(m => m.activo).length}</strong><span>Mesas activas</span></article>
                        <article><strong>{directorioMesasAdmin.filter(m => !m.activo).length}</strong><span>Mesas inactivas</span></article>
                      </div>
                      <div className="e27-college-mesas-tabs" role="tablist" aria-label="Consultar colegios o mesas">
                        <button type="button" className={pestanaColegiosMesas === 'colegios' ? 'is-active' : ''} onClick={() => setPestanaColegiosMesas('colegios')}>Colegios</button>
                        <button type="button" className={pestanaColegiosMesas === 'mesas' ? 'is-active' : ''} onClick={() => setPestanaColegiosMesas('mesas')}>Mesas</button>
                      </div>
                      {cargandoDirectorioAdmin ? <div className="e27-empty-state"><strong>Cargando registros…</strong><span>Consultando colegios, responsables y mesas.</span></div> : pestanaColegiosMesas === 'colegios' ? (
                        <>
                          <div className="e27-directory-filters">
                            <label>1. Elegir circuito
                              <select value={filtroCircuitoMesasAdmin} onChange={e => {setFiltroCircuitoMesasAdmin(e.target.value);setFiltroColegioMesasAdmin('');setColegioAsignarResponsableAbierto(null);}}>
                                <option value="">Todos los circuitos</option>
                                {[...new Set(directorioColegiosAdmin.map(c => c.circuito).filter(Boolean))].sort().map(c => <option key={c} value={c!}>Circuito {c}</option>)}
                              </select>
                            </label>
                            <label>2. Elegir colegio
                              <select value={filtroColegioMesasAdmin} onChange={e => {setFiltroColegioMesasAdmin(e.target.value);setColegioAsignarResponsableAbierto(null);}}>
                                <option value="">Seleccionar establecimiento…</option>
                                {directorioColegiosAdmin.filter(c => !filtroCircuitoMesasAdmin || c.circuito === filtroCircuitoMesasAdmin).sort((a,b)=>a.nombre.localeCompare(b.nombre,'es')).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                              </select>
                            </label>
                            <label>Estado de asignación
                              <select value={filtroResponsableColegioAdmin} onChange={e => setFiltroResponsableColegioAdmin(e.target.value as 'todos' | 'con' | 'sin')}>
                                <option value="todos">Todos</option><option value="con">Con responsable</option><option value="sin">Sin responsable</option>
                              </select>
                            </label>
                          </div>
                          {(() => {
                            const colegio = directorioColegiosAdmin.find(c => c.id === filtroColegioMesasAdmin);
                            const asignados = colegio ? (responsablesPorColegioAdmin[colegio.id] || []) : [];
                            const tieneResponsable = asignados.length > 0;
                            const coincideAsignacion = filtroResponsableColegioAdmin === 'todos' || (filtroResponsableColegioAdmin === 'con' ? tieneResponsable : !tieneResponsable);
                            if (!colegio) return <div className="e27-empty-state"><strong>Seleccioná un colegio para administrarlo</strong><span>Primero elegí el circuito y después el establecimiento. Vas a poder editarlo, administrar sus mesas y asignar uno o más responsables.</span></div>;
                            if (!coincideAsignacion) return <div className="e27-empty-state"><strong>El colegio no coincide con el filtro</strong><span>Cambiá el estado de asignación para visualizarlo.</span></div>;
                            const mesasColegio = directorioMesasAdmin.filter(m => m.colegio_id === colegio.id);
                            const activas = mesasColegio.filter(m => m.activo);
                            return <article className="e27-audit-card e27-directory-selected-card">
                              <div className="e27-audit-card-main"><div><strong>{colegio.nombre}</strong><small>Circuito {colegio.circuito || '—'} · {colegio.activo ? 'Colegio activo' : 'Colegio inactivo'}</small></div><span className={tieneResponsable ? 'e27-audit-status is-ok' : 'e27-audit-status is-pending'}>{tieneResponsable ? 'Con responsable' : 'Sin responsable'}</span></div>
                              <div className="e27-audit-card-meta"><span>{activas.length} mesas activas</span><span>{mesasColegio.length} registros totales</span></div>
                              {asignados.length ? <div className="e27-audit-responsables">{asignados.map((a,i) => <span key={colegio.id+'-'+i}>{a.nombre}{a.email ? ' · '+a.email : ''}</span>)}</div> : <small className="e27-audit-muted">Todavía no tiene un responsable activo asignado.</small>}
                              <div className="e27-directory-assignment">
                                <div><strong>Responsables del colegio</strong><small>Una misma persona puede estar asignada a varios establecimientos.</small></div>
                                <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => {setColegioAsignarResponsableAbierto(colegioAsignarResponsableAbierto === colegio.id ? null : colegio.id);setResponsableAsignarPorColegio(old=>({...old,[colegio.id]:''}));}}>
                                  {colegioAsignarResponsableAbierto === colegio.id ? 'Cerrar asignación' : '+ Adjuntar responsable'}
                                </button>
                                {colegioAsignarResponsableAbierto === colegio.id && <div className="e27-directory-assignment-form">
                                  <label>Seleccionar responsable existente
                                    <select value={responsableAsignarPorColegio[colegio.id] || ''} onChange={e=>setResponsableAsignarPorColegio(old=>({...old,[colegio.id]:e.target.value}))}>
                                      <option value="">Elegir responsable…</option>
                                      {usuariosAdmin.filter(u=>u.activo).sort((a,b)=>a.nombre.localeCompare(b.nombre,'es')).map(u=>{
                                        const yaAsignado=u.colegios.some(item=>item.colegio_id===colegio.id);
                                        const cantidad=u.colegios.length;
                                        return <option key={u.user_id} value={u.user_id} disabled={yaAsignado}>{u.nombre} · {u.email} · {cantidad} {cantidad===1?'colegio':'colegios'}{yaAsignado?' · Ya asignado':''}</option>;
                                      })}
                                    </select>
                                  </label>
                                  <div className="e27-directory-assignment-actions">
                                    <button type="button" className="e27-white-button e27-white-button-outline" onClick={()=>setColegioAsignarResponsableAbierto(null)}>Cancelar</button>
                                    <button type="button" className="e27-white-button" disabled={!responsableAsignarPorColegio[colegio.id] || guardandoConfiguracionColegio===colegio.id} onClick={()=>void asignarColegioDesdeAdmin(colegio.id)}>{guardandoConfiguracionColegio===colegio.id?'Asignando…':'Asignar responsable'}</button>
                                  </div>
                                  {!usuariosAdmin.some(u=>u.activo) && <small className="e27-audit-muted">No hay responsables activos disponibles. Primero creá o activá una cuenta.</small>}
                                </div>}
                              </div>
                              {colegioEditandoId === colegio.id ? <form className="e27-college-edit-form" onSubmit={e => { e.preventDefault(); void guardarColegioDirectorio(colegio.id); }}>
                                <label>Nombre del colegio<input value={colegioNombreEditado} onChange={e => setColegioNombreEditado(e.target.value)} required maxLength={180}/></label>
                                <div className="e27-college-edit-actions"><button type="button" className="e27-white-button e27-white-button-outline" onClick={() => setColegioEditandoId(null)}>Cancelar</button><button type="submit" className="e27-white-button" disabled={guardandoColegio === colegio.id}>{guardandoColegio === colegio.id ? 'Guardando…' : 'Guardar cambios'}</button></div>
                              </form> : <div className="e27-college-edit-actions">
                                <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => { setColegioEditandoId(colegio.id); setColegioNombreEditado(colegio.nombre); }}>✎ Editar nombre</button>
                                <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => void cambiarEstadoColegioDirectorio(colegio)}>{colegio.activo ? 'Desactivar' : 'Reactivar'}</button>
                                <button type="button" className="e27-white-button e27-danger-button" disabled={eliminandoElemento === colegio.id} onClick={() => void eliminarColegioDirectorio(colegio)}>{eliminandoElemento === colegio.id ? 'Eliminando…' : 'Eliminar colegio'}</button>
                                <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => iniciarEdicionMesasColegio(colegio.id)}>{colegioMesasEditandoId === colegio.id ? 'Actualizar mesas' : 'Editar mesas'}</button>
                                <button type="button" className="e27-white-button e27-reset-school-button" disabled={guardandoConfiguracionColegio===colegio.id} onClick={() => void resetearDatosColegio(colegio as Colegio)}>↻ Restablecer datos del colegio</button>
                              </div>}
                              {colegioMesasEditandoId === colegio.id && <div className="e27-mesas-config">
                                <strong>Numeración y configuración de mesas</strong>
                                {(configuracionMesasColegio[colegio.id] ?? []).map((mesa, indice) => <div className="e27-mesa-config-card" key={mesa.id ?? indice}>
                                  <label>Mesa {indice + 1}<input type="number" min="1" max="100000" value={mesa.numero} onChange={e=>setConfiguracionMesasColegio(old=>({...old,[colegio.id]:(old[colegio.id]??[]).map((item,i)=>i===indice?{...item,numero:e.target.value}:item)}))}/></label>
                                  <button type="button" className="e27-white-button e27-white-button-outline" onClick={()=>setConfiguracionMesasColegio(old=>({...old,[colegio.id]:(old[colegio.id]??[]).filter((_,i)=>i!==indice)}))}>Quitar</button>
                                </div>)}
                                <div className="e27-college-edit-actions">
                                  <button type="button" className="e27-white-button e27-white-button-outline" onClick={()=>setConfiguracionMesasColegio(old=>({...old,[colegio.id]:[...(old[colegio.id]??[]),{id:null,numero:String(Math.max(0,...(old[colegio.id]??[]).map(m=>Number(m.numero)||0))+1),reportes_total:0}]}))}>+ Agregar mesa</button>
                                  <button type="button" className="e27-white-button" disabled={guardandoConfiguracionColegio===colegio.id} onClick={()=>guardarConfiguracionColegioAdmin(colegio as Colegio)}>{guardandoConfiguracionColegio===colegio.id?'Guardando…':'Guardar mesas'}</button>
                                  <button type="button" className="e27-white-button e27-white-button-outline" onClick={()=>setColegioMesasEditandoId(null)}>Cancelar</button>
                                </div>
                              </div>}
                            </article>;
                          })()}
                        </>
                      ) : (
                        <>
                          <div className="e27-directory-filters">
                            <label>1. Elegir circuito
                              <select value={filtroCircuitoMesasAdmin} onChange={e => {setFiltroCircuitoMesasAdmin(e.target.value);setFiltroColegioMesasAdmin('');}}>
                                <option value="">Todos los circuitos</option>
                                {[...new Set(directorioColegiosAdmin.map(c => c.circuito).filter(Boolean))].sort().map(c => <option key={c} value={c!}>Circuito {c}</option>)}
                              </select>
                            </label>
                            <label>2. Elegir colegio
                              <select value={filtroColegioMesasAdmin} onChange={e => setFiltroColegioMesasAdmin(e.target.value)}>
                                <option value="">Todos los colegios</option>
                                {directorioColegiosAdmin.filter(c => !filtroCircuitoMesasAdmin || c.circuito === filtroCircuitoMesasAdmin).sort((a,b)=>a.nombre.localeCompare(b.nombre,'es')).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                              </select>
                            </label>
                            <label>Responsable
                              <select value={filtroResponsableMesaAdmin} onChange={e => setFiltroResponsableMesaAdmin(e.target.value as 'todos' | 'con' | 'sin')}><option value="todos">Todos</option><option value="con">Con responsable</option><option value="sin">Sin responsable</option></select>
                            </label>
                          </div>
                          {(() => {
                            const mesasFiltradas = directorioMesasAdmin.filter(m => {
                              const tieneResponsable = (responsablesPorColegioAdmin[m.colegio_id] || []).length > 0;
                              const coincideResponsable = filtroResponsableMesaAdmin === 'todos' || (filtroResponsableMesaAdmin === 'con' ? tieneResponsable : !tieneResponsable);
                              return coincideResponsable && (!filtroCircuitoMesasAdmin || m.circuito === filtroCircuitoMesasAdmin) && (!filtroColegioMesasAdmin || m.colegio_id === filtroColegioMesasAdmin);
                            });
                            const conteos = new Map<string, number>();
                            mesasFiltradas.forEach(m => { const k = m.colegio_id+'|'+m.numero; conteos.set(k,(conteos.get(k)||0)+1); });
                            const duplicadas = [...conteos.values()].filter(n => n > 1).length;
                            return <>
                              <div className="e27-audit-duplicate-summary">{mesasFiltradas.length} registros de mesas · {duplicadas} numeraciones duplicadas en el filtro</div>
                              <div className="e27-audit-list">
                                {mesasFiltradas.sort((a,b)=>a.circuito?.localeCompare(b.circuito||'') || a.colegio_nombre.localeCompare(b.colegio_nombre,'es') || a.numero-b.numero).map(m => {
                                  const repetida = (conteos.get(m.colegio_id+'|'+m.numero)||0)>1;
                                  return <article className={'e27-audit-card e27-audit-mesa '+(repetida?'is-duplicate':'')} key={m.id}>
                                    <div className="e27-audit-card-main"><div><strong>{m.colegio_nombre} · Mesa {m.numero}</strong><small>Circuito {m.circuito || '—'} · {m.electores_habilitados.toLocaleString('es-AR')} electores · ID {m.id.slice(0,8)}</small></div><span className={repetida?'e27-audit-status is-pending':m.activo?'e27-audit-status is-ok':'e27-audit-status is-muted'}>{repetida?'Posible duplicada':m.activo?'Activa':'Inactiva'}</span></div>
                                    {mesaDirectorioEditandoId === m.id ? <div className="e27-college-edit-form"><div className="e27-mesa-audit-filters">
                                      <label>Número de mesa<input type="number" min="1" value={mesaDirectorioNumero} onChange={e => setMesaDirectorioNumero(e.target.value)}/></label>
                                      <label>Electores habilitados<input type="number" min="0" value={mesaDirectorioElectores} onChange={e => setMesaDirectorioElectores(e.target.value)}/></label>
                                    </div><div className="e27-college-edit-actions"><button type="button" className="e27-white-button e27-white-button-outline" onClick={() => setMesaDirectorioEditandoId(null)}>Cancelar</button><button type="button" className="e27-white-button" onClick={() => void guardarMesaDirectorio(m.id)} disabled={eliminandoElemento === m.id}>{eliminandoElemento === m.id ? 'Guardando…' : 'Guardar mesa'}</button></div></div> : <div className="e27-college-edit-actions">
                                      <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => {setMesaDirectorioEditandoId(m.id);setMesaDirectorioNumero(String(m.numero));setMesaDirectorioElectores(String(m.electores_habilitados));}}>✎ Editar</button>
                                      <button type="button" className="e27-white-button e27-white-button-outline" disabled={eliminandoElemento === m.id} onClick={() => void cambiarEstadoMesaDirectorio(m)}>{eliminandoElemento === m.id ? 'Actualizando…' : m.activo ? 'Desactivar' : 'Reactivar'}</button>
                                      <button type="button" className="e27-white-button e27-white-button-outline" disabled={eliminandoElemento === m.id || !m.activo} onClick={() => void resetearDatosMesa(m)}>{eliminandoElemento === m.id ? 'Restableciendo…' : 'Restablecer datos'}</button>
                                      <button type="button" className="e27-white-button e27-danger-button" disabled={eliminandoElemento === m.id} onClick={() => void eliminarMesaDirectorio(m)}>{eliminandoElemento === m.id ? 'Eliminando…' : 'Eliminar mesa'}</button>
                                    </div>}
                                  </article>;
                                })}
                                {!mesasFiltradas.length && <div className="e27-empty-state"><strong>No hay mesas para este filtro</strong><span>Probá con otro circuito o colegio.</span></div>}
                              </div>
                            </>;
                          })()}
                        </>
                      )}
                    </section>
                  )}
                  {seccionAdmin === 'colegios' && (
                    <section className="e27-panel e27-college-admin-panel">
                      <div className="e27-college-admin-intro">
                        <div>
                          <span className="e27-kicker">DIRECTORIO DE ESTABLECIMIENTOS</span>
                          <h3>Colegios registrados</h3>
                          <p>Administrá el nombre, la numeración oficial de mesas y la asignación de responsables. El circuito y el identificador cartográfico se conservan.</p>
                        </div>
                        <div className="e27-college-admin-count"><strong>{cantidadColegiosActivos || colegios.length}</strong><span>establecimientos activos en Supabase</span></div>
                      </div>
                      {colegios.length === 0 ? (
                        <div className="e27-empty-state"><strong>No hay colegios activos para administrar</strong><span>Revisá que los establecimientos estén cargados y activos en Supabase.</span></div>
                      ) : (
                        <>
                          <label className="e27-admin-search-label" htmlFor="e27-buscar-colegios">Buscar establecimiento</label>
                          <input id="e27-buscar-colegios" type="search" className="e27-admin-search" value={busquedaColegios} onChange={(e) => setBusquedaColegios(e.target.value)} placeholder="Nombre, circuito o número de mesa…" />
                          <div className="e27-college-admin-list">
                          {colegios.filter((colegio) => {
                            const q = busquedaColegios.trim().toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                            const texto = [colegio.nombre, colegio.circuito || '', ...mesas.filter((mesa) => mesa.colegio_id === colegio.id).map((mesa) => String(mesa.numero))].join(' ').toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                            return !q || texto.includes(q);
                          }).map((colegio) => (
                            <article className="e27-college-admin-row" key={colegio.id}>
                              <div className="e27-college-admin-meta">
                                <span className="e27-college-admin-icon">⌂</span>
                                <div>
                                  <small>ESTABLECIMIENTO</small>
                                  <strong>{colegio.nombre}</strong>
                                  <span>Circuito {colegio.circuito || '—'}</span>
                                  <span>{mesas.filter((mesa) => mesa.colegio_id === colegio.id).length} mesas activas · {mesas.filter((mesa) => mesa.colegio_id === colegio.id).map((mesa) => mesa.numero).sort((a, b) => a - b).join(', ') || 'Sin mesas cargadas'}</span>
                                </div>
                              </div>
                              {colegioEditandoId === colegio.id ? (
                                <form className="e27-college-edit-form" onSubmit={guardarNombreColegio}>
                                  <label>Nuevo nombre del colegio
                                    <input
                                      autoFocus
                                      value={colegioNombreEditado}
                                      onChange={(e) => setColegioNombreEditado(e.target.value)}
                                      maxLength={180}
                                      placeholder="Ingresá el nombre correcto"
                                      required
                                    />
                                  </label>
                                  <div className="e27-college-edit-actions">
                                    <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => { setColegioEditandoId(null); setColegioNombreEditado(''); setMensaje(''); }} disabled={guardandoColegio === colegio.id}>Cancelar</button>
                                    <button type="submit" className="e27-white-button" disabled={guardandoColegio === colegio.id || !colegioNombreEditado.trim()}>{guardandoColegio === colegio.id ? 'Guardando…' : 'Guardar nombre'}</button>
                                  </div>
                                </form>
                              ) : (
                                <button type="button" className="e27-white-button e27-college-edit-button" onClick={() => { setColegioEditandoId(colegio.id); setColegioNombreEditado(colegio.nombre); setMensaje(''); }}>
                                  ✎ Editar nombre
                                </button>
                              )}
                              <div className="e27-college-edit-actions">
                                <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => iniciarEdicionMesasColegio(colegio.id)}>
                                  {colegioMesasEditandoId === colegio.id ? 'Actualizar mesas' : 'Editar mesas'}
                                </button>
                              </div>
                              {colegioMesasEditandoId === colegio.id && (
                                <div className="e27-mesas-config">
                                  <strong>Numeración de mesas</strong>
                                  {(configuracionMesasColegio[colegio.id] ?? []).map((mesa, indice) => (
                                    <div className="e27-mesa-config-card" key={mesa.id ?? indice}>
                                      <label>Mesa {indice + 1}
                                        <input type="number" min="1" max="100000" value={mesa.numero}
                                          onChange={(e) => setConfiguracionMesasColegio((old) => ({
                                            ...old,
                                            [colegio.id]: (old[colegio.id] ?? []).map((item, i) => i === indice ? { ...item, numero: e.target.value } : item),
                                          }))} />
                                      </label>
                                      <button type="button" className="e27-white-button e27-white-button-outline"
                                        onClick={() => setConfiguracionMesasColegio((old) => ({ ...old, [colegio.id]: (old[colegio.id] ?? []).filter((_, i) => i !== indice) }))}>Quitar</button>
                                    </div>
                                  ))}
                                  <div className="e27-college-edit-actions">
                                    <button type="button" className="e27-white-button e27-white-button-outline"
                                      onClick={() => setConfiguracionMesasColegio((old) => ({ ...old, [colegio.id]: [...(old[colegio.id] ?? []), { id: null, numero: String(Math.max(0, ...(old[colegio.id] ?? []).map((m) => Number(m.numero) || 0)) + 1), reportes_total: 0 }] }))}>+ Agregar mesa</button>
                                    <button type="button" className="e27-white-button"
                                      disabled={guardandoConfiguracionColegio === colegio.id}
                                      onClick={() => guardarConfiguracionColegioAdmin(colegio)}>
                                      {guardandoConfiguracionColegio === colegio.id ? 'Guardando…' : 'Guardar mesas'}
                                    </button>
                                    <button type="button" className="e27-white-button e27-white-button-outline"
                                      onClick={() => setColegioMesasEditandoId(null)}>Cancelar</button>
                                  </div>
                                </div>
                              )}
                              <div className="e27-college-edit-actions">
                                <button type="button" className="e27-white-button e27-reset-school-button"
                                  disabled={guardandoConfiguracionColegio === colegio.id}
                                  onClick={() => void resetearDatosColegio(colegio)}>
                                  {guardandoConfiguracionColegio === colegio.id ? 'Procesando…' : '↻ Resetear datos del colegio'}
                                </button>
                              </div>
                              <div className="e27-college-edit-actions">
                                <select value={responsableAsignarPorColegio[colegio.id] ?? ''}
                                  onChange={(e) => setResponsableAsignarPorColegio((old) => ({ ...old, [colegio.id]: e.target.value }))}>
                                  <option value="">Asignar a responsable…</option>
                                  {usuariosAdmin.filter((u) => u.activo).map((u) => <option key={u.user_id} value={u.user_id}>{u.nombre} · {u.email}</option>)}
                                </select>
                                <button type="button" className="e27-white-button"
                                  disabled={guardandoConfiguracionColegio === colegio.id || !responsableAsignarPorColegio[colegio.id]}
                                  onClick={() => asignarColegioDesdeAdmin(colegio.id)}>Asignar colegio</button>
                              </div>
                            </article>
                          ))}
                          {colegios.filter((colegio) => {
                            const q = busquedaColegios.trim().toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                            const texto = [colegio.nombre, colegio.circuito || '', ...mesas.filter((mesa) => mesa.colegio_id === colegio.id).map((mesa) => String(mesa.numero))].join(' ').toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                            return !q || texto.includes(q);
                          }).length === 0 && <div className="e27-empty-state"><strong>No hay establecimientos que coincidan</strong><span>Probá con otro nombre, circuito o número de mesa.</span></div>}
                          </div>
                        </>
                      )}
                      <p className="e27-college-admin-note">El identificador_kml que vincula el establecimiento con su polígono cartográfico se conserva aunque cambies el nombre visible. Cambiar el nombre visible no modifica responsables, circuito, mesas, electores ni reportes.</p>
                    </section>
                  )}
                  {seccionAdmin === 'responsables' && (
                    <section className="e27-panel e27-responsable-admin-panel">
                      <span className="e27-kicker">NUEVO RESPONSABLE</span>
                      <form className="e27-capture-form e27-responsable-admin-form" onSubmit={crearResponsableEnSupabase}>
                        <div className="e27-responsable-admin-fields">
                          <label>Nombre y apellido<input value={responsableNombre} onChange={(e) => { setResponsableNombre(e.target.value); }} placeholder="Nombre completo" autoComplete="name" required /></label>
                          <label>Correo electrónico<input type="email" value={responsableEmail} onChange={(e) => { setResponsableEmail(e.target.value); }} placeholder="responsable@correo.com" autoComplete="email" required /></label>
                          <label>Contraseña inicial<input type="password" value={responsablePassword} onChange={(e) => setResponsablePassword(e.target.value)} placeholder="Mínimo 12 caracteres" autoComplete="new-password" minLength={12} required /><small className="e27-admin-field-help">La definís vos y se entrega al responsable por un canal privado.</small></label>
                          <label>Confirmar contraseña<input type="password" value={confirmarResponsablePassword} onChange={(e) => setConfirmarResponsablePassword(e.target.value)} placeholder="Repetir contraseña" autoComplete="new-password" minLength={12} required /></label>
                          <label className="e27-responsable-admin-school">Establecimiento
                            <select value={responsableColegio} onChange={(e) => { setResponsableColegio(e.target.value); }} required>
                              <option value="">Seleccionar colegio</option>
                              {colegios.map((c) => <option key={c.id} value={c.id}>{c.nombre} · Circuito {c.circuito || '—'}</option>)}
                            </select>
                          </label>
                        </div>

                        <section className="e27-mesas-config" aria-label="Configuración de mesas del establecimiento">
                          <div className="e27-mesas-config-heading">
                            <div>
                              <span className="e27-kicker">CONFIGURACIÓN DEL ESTABLECIMIENTO</span>
                              <h3>Mesas electorales</h3>
                              <p>Indicá cuántas mesas tiene el colegio y completá el número real de cada una. El responsable cargará luego los electores habilitados de su mesa.</p>
                            </div>
                            <label className="e27-mesas-count">Cantidad de mesas
                              <input type="number" min="1" max="100" step="1" value={responsableCantidadMesas} onChange={(e) => cambiarCantidadMesasResponsable(e.target.value)} required />
                            </label>
                          </div>

                          {responsableMesasConfig.length > 0 ? (
                            <div className="e27-mesas-config-grid">
                              {responsableMesasConfig.map((mesa, indice) => (
                                <div className="e27-mesa-config-card" key={indice}>
                                  <span className="e27-mesa-config-index">MESA {indice + 1}</span>
                                  <label>Número de mesa
                                    <input type="number" min="1" step="1" value={mesa.numero} onChange={(e) => actualizarMesaResponsable(indice, 'numero', e.target.value)} required />
                                  </label>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="e27-mesas-config-empty">Ingresá una cantidad de mesas entre 1 y 100 para generar los campos de configuración.</div>
                          )}
                        </section>

                        <p className="e27-responsable-admin-note">El responsable verá solamente las mesas de este establecimiento. Desde su cuenta podrá informar y guardar los electores habilitados reales de cada mesa; esa cantidad puede variar entre mesas. La cuenta, el perfil, la asignación y las mesas se guardarán desde una función segura de Supabase.</p>
                        <button className="e27-white-button e27-responsable-preview-button" type="submit" disabled={guardandoAltaResponsable}>{guardandoAltaResponsable ? 'Creando cuenta y mesas…' : 'Crear cuenta y guardar asignación'}</button>
                      </form>

                      {cuentaCreadaEmail && (
                        <div className="e27-user-success" role="status">
                          <strong>Cuenta creada correctamente</strong>
                          <span>{cuentaCreadaEmail}</span>
                          <small>La contraseña inicial quedó configurada. Por seguridad, no se vuelve a mostrar en pantalla.</small>
                        </div>
                      )}
                      <div className="e27-empty-state"><strong>Alta conectada con Supabase</strong><span>Al crear cada responsable se registra su cuenta, perfil, establecimiento y números de mesa. Los electores habilitados los completa el responsable desde su acceso.</span></div>
                    </section>
                  )}
                  {seccionAdmin === 'usuarios' && (
                    <section className="e27-panel e27-users-admin-panel">
                      <div className="e27-users-panel-heading">
                        <div><span className="e27-kicker">CUENTAS REGISTRADAS</span><h3>Responsables de escuela</h3><p>Desde acá podés restablecer contraseñas y modificar la cantidad de mesas activas del colegio asignado. Los cambios de mesas afectan a todos los responsables vinculados a ese establecimiento.</p></div>
                        <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => void cargarUsuariosAdmin()} disabled={cargandoUsuariosAdmin}>{cargandoUsuariosAdmin ? 'Actualizando…' : '↻ Actualizar listado'}</button>
                      </div>
                      {cargandoUsuariosAdmin ? (
                        <div className="e27-empty-state"><strong>Cargando usuarios…</strong><span>Consultando las cuentas y asignaciones registradas en Supabase.</span></div>
                      ) : usuariosAdmin.length === 0 ? (
                        <div className="e27-empty-state"><strong>No hay responsables registrados</strong><span>Cuando crees una cuenta desde “Alta de responsables de escuela”, aparecerá en este listado.</span></div>
                      ) : (
                        <>
                          <label className="e27-admin-search-label" htmlFor="e27-buscar-responsables">Buscar responsable</label>
                          <input id="e27-buscar-responsables" type="search" className="e27-admin-search" value={busquedaResponsables} onChange={(e) => setBusquedaResponsables(e.target.value)} placeholder="Nombre, correo, colegio, circuito o mesa…" />
                          <div className="e27-users-list">
                          {usuariosAdmin.filter((usuario) => {
                            const q = busquedaResponsables.trim().toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                            const texto = [usuario.nombre, usuario.email, ...usuario.colegios.flatMap((colegio) => [colegio.nombre, colegio.circuito || '', ...colegio.numeros_mesas.map(String)])].join(' ').toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                            return !q || texto.includes(q);
                          }).map((usuario) => (
                            <article className="e27-user-card" key={usuario.user_id}>
                              <div className="e27-user-card-top">
                                <div className="e27-user-avatar" aria-hidden="true">{(usuario.nombre || usuario.email || 'U').trim().slice(0, 1).toUpperCase()}</div>
                                <div className="e27-user-identity">
                                  <strong>{usuario.nombre || 'Sin nombre'}</strong>
                                  <span className="e27-user-email">{usuario.email}</span>
                                  <small>{usuario.creado_en ? `${usuario.activo ? 'Activo desde' : 'Alta'}: ${new Date(usuario.creado_en).toLocaleDateString('es-AR')}` : 'Fecha de alta no disponible'}</small>
                                </div>
                                <span className={`e27-user-status ${usuario.activo ? 'is-active' : 'is-inactive'}`}>{usuario.activo ? 'Activo' : 'Inactivo'}</span>
                              </div>
                              <div className="e27-user-actions-row">
                                <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => {
                                  const abrir = usuarioDatosEditando !== usuario.user_id;
                                  setUsuarioDatosEditando(abrir ? usuario.user_id : null);
                                  setNombreUsuarioEditado(usuario.nombre || '');
                                  setEmailUsuarioEditado(usuario.email || '');
                                  setMensaje('');
                                }}>✎ Modificar datos</button>
                                <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => { setUsuarioPasswordEditando(usuarioPasswordEditando === usuario.user_id ? null : usuario.user_id); setNuevaPasswordUsuario(''); setConfirmarNuevaPasswordUsuario(''); setMensaje(''); }}>♧ Cambiar contraseña</button>
                                <button
                                  type="button"
                                  className="e27-white-button e27-danger-button"
                                  onClick={() => {
                                    setUsuarioEliminarConfirmando(usuarioEliminarConfirmando === usuario.user_id ? null : usuario.user_id);
                                    setConfirmacionEliminarUsuario('');
                                    setMensaje('');
                                  }}
                                >Eliminar responsable</button>
                              </div>
                              {usuarioDatosEditando === usuario.user_id && (
                                <form className="e27-user-edit-form" onSubmit={(e) => { e.preventDefault(); void guardarDatosResponsable(usuario.user_id); }}>
                                  <div className="e27-user-edit-grid">
                                    <label>Nombre y apellido
                                      <input type="text" value={nombreUsuarioEditado} onChange={(e) => setNombreUsuarioEditado(e.target.value)} minLength={2} maxLength={120} autoComplete="name" required />
                                    </label>
                                    <label>Correo electrónico de acceso
                                      <input type="email" value={emailUsuarioEditado} onChange={(e) => setEmailUsuarioEditado(e.target.value)} maxLength={254} autoComplete="email" required />
                                    </label>
                                  </div>
                                  <div className="e27-user-edit-buttons">
                                    <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => setUsuarioDatosEditando(null)}>Cancelar</button>
                                    <button type="submit" className="e27-white-button" disabled={guardandoDatosUsuario === usuario.user_id}>{guardandoDatosUsuario === usuario.user_id ? 'Guardando…' : 'Guardar datos'}</button>
                                  </div>
                                </form>
                              )}
                              {usuarioEliminarConfirmando === usuario.user_id && (
                                <div className="e27-delete-confirm-panel">
                                  <strong>Eliminar definitivamente a {usuario.nombre || usuario.email}</strong>
                                  <p>Se borrará su cuenta de acceso y sus reportes de participación y escrutinio. Los colegios y las mesas no se eliminan. Los reportes cargados por otras personas se conservan.</p>
                                  <p>Esta acción no se puede deshacer. Para confirmar, escribí <b>ELIMINAR CUENTA</b>.</p>
                                  <label>Confirmación
                                    <input value={confirmacionEliminarUsuario} onChange={(e) => setConfirmacionEliminarUsuario(e.target.value)} autoComplete="off" placeholder="ELIMINAR CUENTA" />
                                  </label>
                                  <div className="e27-delete-confirm-actions">
                                    <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => { setUsuarioEliminarConfirmando(null); setConfirmacionEliminarUsuario(''); }}>Cancelar</button>
                                    <button type="button" className="e27-white-button e27-danger-button" disabled={confirmacionEliminarUsuario !== 'ELIMINAR CUENTA' || eliminandoElemento === usuario.user_id} onClick={() => void eliminarResponsable(usuario.user_id)}>{eliminandoElemento === usuario.user_id ? 'Eliminando…' : 'Confirmar eliminación'}</button>
                                  </div>
                                </div>
                              )}
                              {usuarioPasswordEditando === usuario.user_id && (
                                <form className="e27-user-edit-form" onSubmit={(e) => { e.preventDefault(); void guardarPasswordUsuario(usuario.user_id); }}>
                                  <div className="e27-user-edit-grid">
                                    <label>Nueva contraseña<input type="password" value={nuevaPasswordUsuario} onChange={(e) => setNuevaPasswordUsuario(e.target.value)} minLength={12} autoComplete="new-password" placeholder="Mínimo 12 caracteres" required /></label>
                                    <label>Confirmar contraseña<input type="password" value={confirmarNuevaPasswordUsuario} onChange={(e) => setConfirmarNuevaPasswordUsuario(e.target.value)} minLength={12} autoComplete="new-password" placeholder="Repetir contraseña" required /></label>
                                  </div>
                                  <div className="e27-user-edit-buttons"><button type="button" className="e27-white-button e27-white-button-outline" onClick={() => { setUsuarioPasswordEditando(null); setNuevaPasswordUsuario(''); setConfirmarNuevaPasswordUsuario(''); }}>Cancelar</button><button type="submit" className="e27-white-button" disabled={guardandoPasswordUsuario === usuario.user_id}>{guardandoPasswordUsuario === usuario.user_id ? 'Actualizando…' : 'Guardar nueva contraseña'}</button></div>
                                </form>
                              )}
                              <div className="e27-user-schools">
                                {usuario.colegios.map((colegio) => {
                                  const key = `${usuario.user_id}:${colegio.colegio_id}`;
                                  return (
                                    <div className="e27-user-school-row" key={colegio.colegio_id}>
                                      <div className="e27-user-school-copy">
                                        <small>Colegio asignado</small>
                                        <strong>{colegio.nombre}</strong>
                                        <span className={`e27-user-school-status ${colegio.activo ? 'is-active' : 'is-inactive'}`}>{colegio.activo ? 'Colegio activo' : 'Colegio inactivo'}</span>
                                        <span className="e27-user-circuit">Circuito {colegio.circuito || '—'}</span>
                                        <span className="e27-user-mesas-summary">{colegio.cantidad_mesas} {colegio.cantidad_mesas === 1 ? 'mesa activa' : 'mesas activas'}{colegio.numeros_mesas.length ? ` · N.º ${colegio.numeros_mesas.join(', ')}` : ''}</span>
                                      </div>
                                      <div className="e27-assignment-actions">
                                        <button
                                          type="button"
                                          className="e27-white-button e27-danger-button e27-white-button-outline"
                                          onClick={() => setAsignacionEliminarConfirmando(asignacionEliminarConfirmando === key ? null : key)}
                                        >Quitar colegio de esta cuenta</button>
                                      </div>
                                      {asignacionEliminarConfirmando === key && (
                                        <div className="e27-delete-confirm-panel e27-assignment-confirm-panel">
                                          <strong>Quitar asignación de {colegio.nombre}</strong>
                                          <p>La persona dejará de tener este colegio asignado. El colegio, sus mesas y todos sus reportes permanecen en el Observatorio. Esta acción no elimina datos electorales.</p>
                                          <div className="e27-delete-confirm-actions">
                                            <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => setAsignacionEliminarConfirmando(null)}>Cancelar</button>
                                            <button type="button" className="e27-white-button e27-danger-button" disabled={eliminandoElemento === key} onClick={() => void quitarAsignacionColegio(usuario.user_id, colegio.colegio_id)}>{eliminandoElemento === key ? 'Quitando…' : 'Confirmar y quitar'}</button>
                                          </div>
                                        </div>
                                      )}
                                      {usuarioMesasEditando === key ? (
                                        <form className="e27-user-mesas-form e27-user-mesas-config-form" onSubmit={(e) => { e.preventDefault(); void guardarConfiguracionMesasDeUsuario(usuario.user_id, colegio.colegio_id); }}>
                                          <div className="e27-user-mesas-form-heading">
                                            <strong>Configuración de mesas</strong>
                                            <span>Podés cambiar el número, agregar o quitar mesas. Las que tengan reportes asociados no se pueden quitar, pero sí renumerar.</span>
                                          </div>
                                          <div className="e27-user-mesas-editor-list">
                                            {(configuracionMesasUsuario[key] ?? []).map((mesa, index) => (
                                              <div className="e27-user-mesa-editor" key={mesa.id || `nueva-${index}`}>
                                                <label>
                                                  Número de mesa
                                                  <input
                                                    type="number"
                                                    min="1"
                                                    max="100000"
                                                    step="1"
                                                    inputMode="numeric"
                                                    value={mesa.numero}
                                                    onChange={(e) => setConfiguracionMesasUsuario((old) => ({
                                                      ...old,
                                                      [key]: (old[key] ?? []).map((item, itemIndex) => itemIndex === index ? { ...item, numero: e.target.value } : item),
                                                    }))}
                                                    required
                                                  />
                                                </label>
                                                <span>
                                                  {mesa.reportes_total > 0
                                                    ? `Con historial: ${mesa.reportes_total} reporte(s). Se puede renumerar, no quitar.`
                                                    : mesa.id ? 'Existente · sin reportes' : 'Mesa nueva'}
                                                </span>
                                                {mesa.id ? (
                                                  <button
                                                    type="button"
                                                    className="e27-white-button e27-danger-button e27-remove-mesa-button"
                                                    onClick={() => {
                                                      setMesaEliminarConfirmando(mesaEliminarConfirmando === mesa.id ? null : mesa.id);
                                                      setConfirmacionEliminarMesa('');
                                                    }}
                                                  >Eliminar</button>
                                                ) : (
                                                  <button
                                                    type="button"
                                                    className="e27-white-button e27-white-button-outline e27-remove-mesa-button"
                                                    onClick={() => setConfiguracionMesasUsuario((old) => ({
                                                      ...old,
                                                      [key]: (old[key] ?? []).filter((_, itemIndex) => itemIndex !== index),
                                                    }))}
                                                    aria-label={`Quitar mesa nueva ${mesa.numero}`}
                                                  >Quitar</button>
                                                )}
                                              </div>
                                            ))}
                                          </div>
                                          {mesaEliminarConfirmando && (configuracionMesasUsuario[key] ?? []).some((item) => item.id === mesaEliminarConfirmando) && (
                                            <div className="e27-delete-confirm-panel e27-mesa-delete-confirm">
                                              <strong>Eliminar definitivamente la Mesa {(configuracionMesasUsuario[key] ?? []).find((item) => item.id === mesaEliminarConfirmando)?.numero}</strong>
                                              <p>Se eliminarán la mesa y sus reportes de participación y escrutinio, incluidos los votos y las franjas horarias asociados. Esto afecta a todas las personas asignadas al colegio. El historial general de auditoría se conserva.</p>
                                              <p>Escribí <b>ELIMINAR MESA Y SUS REPORTES</b> para confirmar.</p>
                                              <label>Confirmación
                                                <input value={confirmacionEliminarMesa} onChange={(e) => setConfirmacionEliminarMesa(e.target.value)} placeholder="ELIMINAR MESA Y SUS REPORTES" autoComplete="off" />
                                              </label>
                                              <div className="e27-delete-confirm-actions">
                                                <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => { setMesaEliminarConfirmando(null); setConfirmacionEliminarMesa(''); }}>Cancelar</button>
                                                <button type="button" className="e27-white-button e27-danger-button" disabled={confirmacionEliminarMesa !== 'ELIMINAR MESA Y SUS REPORTES' || eliminandoElemento === mesaEliminarConfirmando} onClick={() => void eliminarMesaDePrueba(mesaEliminarConfirmando)}>{eliminandoElemento === mesaEliminarConfirmando ? 'Eliminando…' : 'Confirmar eliminación'}</button>
                                              </div>
                                            </div>
                                          )}
                                          <button
                                            type="button"
                                            className="e27-white-button e27-white-button-outline e27-add-mesa-button"
                                            disabled={(configuracionMesasUsuario[key] ?? []).length >= 100}
                                            onClick={() => setConfiguracionMesasUsuario((old) => {
                                              const actual = old[key] ?? [];
                                              const maximo = actual.reduce((max, item) => Math.max(max, Number(item.numero) || 0), 0);
                                              return { ...old, [key]: [...actual, { id: null, numero: String(maximo + 1), reportes_total: 0 }] };
                                            })}
                                          >+ Agregar mesa</button>
                                          <div className="e27-user-mesas-form-actions">
                                            <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => setUsuarioMesasEditando(null)}>Cancelar</button>
                                            <button type="submit" className="e27-white-button" disabled={guardandoMesasUsuario === key || !(configuracionMesasUsuario[key] ?? []).length}>{guardandoMesasUsuario === key ? 'Guardando…' : 'Guardar configuración'}</button>
                                          </div>
                                        </form>
                                      ) : (
                                        <button
                                          type="button"
                                          className="e27-white-button e27-white-button-outline"
                                          onClick={() => {
                                            setUsuarioMesasEditando(key);
                                            setConfiguracionMesasUsuario((old) => ({
                                              ...old,
                                              [key]: colegio.mesas.map((mesa) => ({ id: mesa.id, numero: String(mesa.numero), reportes_total: mesa.reportes_total })),
                                            }));
                                          }}
                                        >✎ Editar mesas y numeración</button>
                                      )}
                                    </div>
                                  );
                                })}
                                {!usuario.colegios.length && <div className="e27-empty-state"><strong>Sin colegio asignado</strong><span>Revisá la asignación de este usuario antes de habilitar su carga.</span></div>}
                              </div>
                            </article>
                          ))}
                          {usuariosAdmin.filter((usuario) => {
                            const q = busquedaResponsables.trim().toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                            const texto = [usuario.nombre, usuario.email, ...usuario.colegios.flatMap((colegio) => [colegio.nombre, colegio.circuito || '', ...colegio.numeros_mesas.map(String)])].join(' ').toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                            return !q || texto.includes(q);
                          }).length === 0 && <div className="e27-empty-state"><strong>No hay responsables que coincidan</strong><span>Probá con otro nombre, correo, colegio, circuito o mesa.</span></div>}
                          </div>
                        </>
                      )}
                    </section>
                  )}

                  {seccionAdmin === 'partidos' && (
                    <>
                    <section className="e27-panel">
                      <span className="e27-kicker">CONFIGURACIÓN ELECTORAL</span>
                      <h3>Modalidad de la elección</h3>
                      <p>Elegí primero el tipo de elección que vas a configurar.</p>
                      <div className="e27-capture-form">
                        <label>Tipo de elección
                          <select value={modalidadPendiente} onChange={(e) => setModalidadPendiente(e.target.value as 'general' | 'paso')}>
                            <option value="general">Elección general</option><option value="paso">PASO</option>
                          </select>
                        </label>
                        <div className="e27-user-edit-buttons">
                          <button type="button" className="e27-white-button" onClick={() => void guardarModalidadElectoral()} disabled={guardandoModalidad || modalidadPendiente === modalidadElectoral}>{guardandoModalidad ? 'Guardando…' : 'Guardar elección'}</button>
                          {modalidadPendiente !== modalidadElectoral && <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => setModalidadPendiente(modalidadElectoral)}>Cancelar</button>}
                        </div>
                        <small>Elección activa: {modalidadElectoral === 'paso' ? 'PASO' : 'Elección general'}.</small>
                      </div>
                    </section>

                    {adminPartidosVista === null ? <div className="e27-admin-choice-grid">
                      <button type="button" className="e27-admin-choice-card" onClick={() => setAdminPartidosVista('partidos')}><span className="e27-admin-choice-icon">▦</span><span className="e27-kicker">ADMINISTRACIÓN</span><strong>Partidos políticos</strong><small>Agregar, modificar, desactivar o eliminar partidos.</small><b>Ingresar →</b></button>
                      <button type="button" className="e27-admin-choice-card" onClick={() => setAdminPartidosVista('listas')}><span className="e27-admin-choice-icon">☷</span><span className="e27-kicker">CANDIDATURAS</span><strong>Listas electorales</strong><small>Crear listas y asignar candidatos para cada cargo.</small><b>Ingresar →</b></button>
                    </div> : <>
                      <button type="button" className="e27-white-button e27-white-button-outline e27-admin-back-choice" onClick={() => setAdminPartidosVista(null)}>← Volver a las opciones</button>
                      {adminPartidosVista === 'partidos' && <section className="e27-panel e27-party-admin-block">
                      <div className="e27-party-admin-heading">
                        <div><span className="e27-kicker">BLOQUE 1</span><h3>Partidos políticos</h3><p>Creá y administrá las fuerzas políticas que participan en esta elección.</p></div>
                        <span className="e27-admin-count">{partidos.length} registrados</span>
                      </div>
                      <form className="e27-capture-form" onSubmit={guardarPartidoEnSupabase}>
                        <label>Nombre del partido<input value={partidoNombre} onChange={(e) => setPartidoNombre(e.target.value)} placeholder="Ej. Unión por la Patria" required /></label>
                        <label>Sigla<input value={partidoSigla} onChange={(e) => setPartidoSigla(e.target.value.toUpperCase())} placeholder="UP" maxLength={12} required /></label>
                        <label>Color identificatorio<input type="color" value={partidoColor} onChange={(e) => setPartidoColor(e.target.value)} /></label>
                        <div className="e27-winner-line"><i style={{background:partidoColor}}/><strong>{partidoNombre || 'Vista previa del partido'} {partidoSigla ? `· ${partidoSigla}` : ''}</strong></div>
                        <div className="e27-user-edit-buttons">
                          <button className="e27-white-button" type="submit" disabled={guardandoPartido}>{guardandoPartido ? 'Guardando…' : partidoEditandoId ? 'Guardar cambios' : 'Agregar partido'}</button>
                          {partidoEditandoId && <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => {setPartidoEditandoId(null);setPartidoNombre('');setPartidoSigla('');setPartidoColor('#2563eb');}}>Cancelar edición</button>}
                        </div>
                      </form>
                      <div className="e27-party-admin-list">
                        {partidos.map(partido => <article className="e27-party-admin-item" key={partido.id}>
                          <div className="e27-party-admin-item-name"><i style={{background:partido.color}}/><div><strong>{partido.nombre}</strong><small>{partido.sigla} · {listasElectorales.filter(l=>l.partido_id===partido.id).length} listas</small></div></div>
                          <div className="e27-party-admin-actions">
                            <button type="button" onClick={()=>editarPartido(partido)}>Editar</button>
                            <button type="button" onClick={()=>void cambiarEstadoPartido(partido)}>{partido.activo===false?'Reactivar':'Desactivar'}</button>
                            <button type="button" className="is-delete" disabled={eliminandoElemento===partido.id} onClick={()=>void eliminarPartidoPolitico(partido)}>{eliminandoElemento===partido.id?'Eliminando…':'Eliminar'}</button>
                          </div>
                        </article>)}
                        {!partidos.length && <div className="e27-empty-state"><strong>No hay partidos cargados</strong><span>Agregá el primer partido para comenzar.</span></div>}
                      </div>
                    </section>}

                    {adminPartidosVista === 'listas' && <section className="e27-panel e27-list-admin-block">
                      <div className="e27-party-admin-heading">
                        <div><span className="e27-kicker">BLOQUE 2</span><h3>Listas electorales y candidaturas</h3><p>Elegí el partido y administrá sus listas. Cada lista puede tener un candidato distinto para cada cargo.</p></div>
                        <span className="e27-admin-count">{listasElectorales.length} listas</span>
                      </div>
                      <label className="e27-list-party-filter">Filtrar por partido
                        <select value={filtroListasPartidoId} onChange={e=>setFiltroListasPartidoId(e.target.value)}>
                          <option value="">Todos los partidos</option>
                          {partidos.map(p=><option key={p.id} value={p.id}>{p.nombre} · {p.sigla}</option>)}
                        </select>
                      </label>
                      <form className="e27-capture-form e27-list-editor-form" onSubmit={guardarListaElectoral}>
                        <h4>{listaEditandoId ? 'Editar lista' : 'Agregar lista a un partido'}</h4>
                        <label>Partido político<select value={listaPartidoId} onChange={e=>setListaPartidoId(e.target.value)} required><option value="">Seleccionar partido</option>{partidos.map(p=><option key={p.id} value={p.id}>{p.nombre} · {p.sigla}</option>)}</select></label>
                        <label>Nombre de la lista<input value={listaNombre} onChange={e=>setListaNombre(e.target.value)} placeholder="Ej. Lista 2" required/></label>
                        <label>Identificador único de la lista<input value={listaSigla} onChange={e=>setListaSigla(e.target.value)} placeholder="Ej. 2, 5 o 10" maxLength={24} required/><small>Debe ser diferente para cada lista del mismo partido. No repitas la sigla del partido.</small></label>
                        <label>Color identificatorio<input type="color" value={listaColor} onChange={e=>setListaColor(e.target.value)}/></label>
                        <fieldset className="e27-list-candidate-fields">
                          <legend>Candidatos de esta lista (completá solo los cargos en los que compite)</legend>
                          <label>Gobernador/a<input value={listaCandidatoGobernador} onChange={e=>setListaCandidatoGobernador(e.target.value)} placeholder="Nombre y apellido"/></label>
                          <label>Senadores/as<input value={listaCandidatoSenador} onChange={e=>setListaCandidatoSenador(e.target.value)} placeholder="Nombre y apellido"/></label>
                          <label>Intendente/a<input value={listaCandidatoIntendente} onChange={e=>setListaCandidatoIntendente(e.target.value)} placeholder="Nombre y apellido"/></label>
                          <label>Concejales<input value={listaCandidatoConcejal} onChange={e=>setListaCandidatoConcejal(e.target.value)} placeholder="Nombre y apellido"/></label>
                        </fieldset>
                        <div className="e27-user-edit-buttons">
                          <button className="e27-white-button" type="submit" disabled={guardandoLista}>{guardandoLista?'Guardando…':listaEditandoId?'Guardar cambios':'Agregar lista'}</button>
                          {listaEditandoId && <button type="button" className="e27-white-button e27-white-button-outline" onClick={()=>{setListaEditandoId(null);setListaPartidoId('');setListaNombre('');setListaSigla('');setListaCandidatoGobernador('');setListaCandidatoSenador('');setListaCandidatoIntendente('');setListaCandidatoConcejal('');setListaColor('#7c3aed');}}>Cancelar edición</button>}
                        </div>
                      </form>
                      <div className="e27-list-admin-list">
                        {listasElectorales.filter(l=>!filtroListasPartidoId||l.partido_id===filtroListasPartidoId).map(lista=>{
                          const partido=partidos.find(p=>p.id===lista.partido_id);
                          const cargos=[['Gobernador/a',lista.candidato_gobernador],['Senadores/as',lista.candidato_senador],['Intendente/a',lista.candidato_intendente],['Concejales',lista.candidato_concejal]].filter(([,c])=>Boolean(c));
                          return <article className="e27-list-admin-item" key={lista.id}>
                            <div className="e27-list-admin-item-head"><i style={{background:lista.color||partido?.color}}/><div><strong>{lista.nombre} · {lista.sigla}</strong><small>{partido?.nombre||'Partido sin identificar'} · {lista.activo?'Activa':'Inactiva'}</small></div></div>
                            <div className="e27-list-candidate-summary">{cargos.length?cargos.map(([cargo,candidato])=><span key={String(cargo)}><b>{cargo}:</b> {String(candidato)}</span>):<small>Sin candidaturas configuradas.</small>}</div>
                            <div className="e27-party-admin-actions">
                              <button type="button" onClick={()=>{setListaEditandoId(lista.id);setListaPartidoId(lista.partido_id);setListaNombre(lista.nombre);setListaSigla(lista.sigla);setListaCandidatoGobernador(lista.candidato_gobernador||'');setListaCandidatoSenador(lista.candidato_senador||'');setListaCandidatoIntendente(lista.candidato_intendente||'');setListaCandidatoConcejal(lista.candidato_concejal||'');setListaColor(lista.color||'#7c3aed');}}>Editar</button>
                              <button type="button" onClick={()=>void cambiarEstadoLista(lista)}>{lista.activo?'Desactivar':'Reactivar'}</button>
                              <button type="button" className="is-delete" disabled={eliminandoElemento===lista.id} onClick={()=>void eliminarListaElectoral(lista)}>{eliminandoElemento===lista.id?'Eliminando…':'Eliminar'}</button>
                            </div>
                          </article>;
                        })}
                        {!listasElectorales.filter(l=>!filtroListasPartidoId||l.partido_id===filtroListasPartidoId).length && <div className="e27-empty-state"><strong>No hay listas para este partido</strong><span>Elegí otro partido o agregá una lista nueva.</span></div>}
                      </div>
                    </section>}
                    </>}
                    </>
                  )}
                  {seccionAdmin === 'escrutinio' && (
                    <>
                      <nav className="e27-tabs" aria-label="Secciones del registro de escrutinio">
                        <button className={`e27-tab ${pestanaEscrutinio === 'carga' ? 'selected' : ''}`} onClick={() => setPestanaEscrutinio('carga')}><span>＋</span><div><strong>Carga de escrutinio</strong><small>Registro de resultados por mesa</small></div></button>
                        <button className={`e27-tab ${pestanaEscrutinio === 'pendientes' ? 'selected' : ''}`} onClick={() => { setPestanaEscrutinio('pendientes'); void cargarReportesAdmin(); }}><span>◷</span><div><strong>Reportes pendientes de aprobación</strong><small>Revisión de los reportes recibidos</small></div></button>
                        <button className={`e27-tab ${pestanaEscrutinio === 'publicados' ? 'selected' : ''}`} onClick={() => setPestanaEscrutinio('publicados')}><span>▥</span><div><strong>Resultados publicados</strong><small>Avance por escuela, circuito y municipio</small></div></button>
                      </nav>
                      {pestanaEscrutinio === 'carga' && <section className="e27-panel"><span className="e27-kicker">REGISTRO DE ESCRUTINIO</span><h3>Carga de escrutinio</h3><div className="e27-empty-state"><strong>Seleccioná una mesa para registrar sus resultados</strong><span>La carga administrativa se vinculará con los colegios y mesas ya configurados.</span></div><p>Los reportes enviados por responsables se revisan en la pestaña “Reportes pendientes de aprobación”. Solo los aprobados se consideran resultados publicados.</p></section>}
                      {pestanaEscrutinio === 'pendientes' && (
                        <section className="e27-panel">
                          <div className="e27-panel-heading"><div><span className="e27-kicker">CONTROL CENTRAL</span><h3>Reportes pendientes de aprobación</h3><p>Solo la administración central puede publicar información en el observatorio público.</p></div><button className="e27-white-button" onClick={() => void cargarReportesAdmin()}>Actualizar</button></div>
                          {reportes.length === 0 ? <div className="e27-empty-state"><strong>No hay reportes pendientes</strong><span>Cuando un responsable envíe información, aparecerá en esta bandeja.</span></div> : <div className="e27-review-grid">{reportes.map((r: any) => {
                            const totalParticipacion = r.franjas?.length ? Number(r.franjas[r.franjas.length - 1].votantes || 0) : 0;
                            return <article key={`${r.tipo}-${r.id}`} className="e27-review-card">
                              <div className="e27-review-card-heading">
                                <span className={`e27-review-type ${r.tipo === 'participacion' ? 'is-turnout' : 'is-scrutiny'}`}>{r.tipo === 'participacion' ? 'PARTICIPACIÓN' : 'ESCRUTINIO'}</span>
                                <span className="e27-review-date">{new Date(r.creado_en).toLocaleString('es-AR')}</span>
                              </div>
                              <h4>{r.colegio || 'Colegio'}</h4>
                              <div className="e27-review-meta">
                                <span><b>Responsable</b>{r.responsable}</span>
                                <span><b>Circuito</b>{r.circuito || '—'}</span>
                                <span><b>Mesa</b>{r.mesa ?? '—'}</span>
                              </div>
                              {r.tipo === 'participacion' ? (
                                <div className="e27-review-detail">
                                  <div className="e27-review-total"><small>ÚLTIMO ACUMULADO</small><strong>{numeroAR(totalParticipacion)} <small>votantes</small></strong><span>{r.electores_habilitados ? `${(totalParticipacion / r.electores_habilitados * 100).toFixed(1)}% de ${numeroAR(r.electores_habilitados)} electores` : 'Padrón no informado'}</span></div>
                                  <div className="e27-review-hours">{(r.franjas ?? []).map((franja: any) => <span key={franja.hora}><b>{franja.hora}</b><strong>{numeroAR(Number(franja.votantes || 0))}</strong><em>{r.electores_habilitados ? `${(Number(franja.votantes || 0) / r.electores_habilitados * 100).toFixed(1)}%` : '—'}</em></span>)}</div>
                                </div>
                              ) : (
                                <div className="e27-review-detail">
                                  {r.votosCategorias?.length ? r.votosCategorias.map((categoria: any) => <section className="e27-review-category" key={categoria.categoria}>
                                    <h5>{categoria.categoria === 'gobernador' ? 'Gobernador' : categoria.categoria === 'senadores' ? 'Senadores' : 'Intendente'} · {numeroAR(categoria.total)} votos</h5>
                                    <div className="e27-review-votes">{categoria.filas.map((fila: any, index: number) => <span key={`${fila.nombre}-${index}`}><i style={{background:fila.color || '#168eae'}}/><b>{fila.nombre}</b><strong>{numeroAR(fila.votos)}</strong></span>)}<span><b>Blancos</b><strong>{numeroAR(categoria.blancos)}</strong></span><span><b>Nulos</b><strong>{numeroAR(categoria.nulos)}</strong></span></div>
                                  </section>) : <><div className="e27-review-total"><small>TOTAL DE VOTOS</small><strong>{numeroAR(r.totalVotos || 0)}</strong><span>Blancos: {numeroAR(Number(r.votos_blancos || 0))} · Nulos: {numeroAR(Number(r.votos_nulos || 0))}</span></div><div className="e27-review-votes">{(r.votosPartidos ?? []).map((fila: any, index: number) => <span key={`${fila.nombre}-${index}`}><i style={{background:fila.color || '#168eae'}}/><b>{fila.nombre}</b><strong>{numeroAR(fila.votos)}</strong></span>)}</div></>}
                                  {r.acta_signed_url ? <a className="e27-acta-review-link" href={r.acta_signed_url} target="_blank" rel="noreferrer"><img src={r.acta_signed_url} alt={`Acta de escrutinio de la mesa ${r.mesa}`} /><span>Ver foto del acta en tamaño completo ↗</span></a> : <span className="e27-acta-review-missing">No se adjuntó una foto del acta</span>}
                                </div>
                              )}
                              {r.tipo === 'escrutinio' && <button className="e27-white-button" style={{width:'100%',marginTop:8}} onClick={() => setEdicionEscrutinioAdmin({ ...r, votosCategorias: (r.votosCategorias || []).map((c: any) => ({ ...c, filas: (c.filas || []).map((f: any) => ({ ...f })) })) })}>Modificar resultados</button>}
                              <button className="e27-white-button e27-review-approve" onClick={() => aprobarReporte(r)}>Aprobar y publicar</button>
                            </article>;
                          })}</div>}
                        </section>
                      )}
                      {edicionEscrutinioAdmin && (
                        <div role="dialog" aria-modal="true" aria-labelledby="e27-editar-escrutinio-titulo" className="e27-modal-backdrop" style={{position:'fixed',inset:0,zIndex:10000,background:'rgba(15,35,48,.62)',display:'flex',alignItems:'center',justifyContent:'center',padding:16}}>
                          <section className="e27-panel" style={{width:'min(760px,100%)',maxHeight:'90vh',overflowY:'auto',boxShadow:'0 20px 60px rgba(0,0,0,.25)'}}>
                            <div className="e27-panel-heading"><div><span className="e27-kicker">EDICIÓN ADMINISTRATIVA</span><h3 id="e27-editar-escrutinio-titulo">Modificar escrutinio · {edicionEscrutinioAdmin.colegio} · Mesa {edicionEscrutinioAdmin.mesa}</h3><p>Corregí los votos cargados por el responsable. Los cambios quedan registrados antes de aprobar.</p></div></div>
                            {(edicionEscrutinioAdmin.votosCategorias || []).map((categoria: any) => (
                              <section className="e27-review-category" key={categoria.id} style={{marginBottom:16}}>
                                <h5>{categoria.categoria === 'gobernador' ? 'Gobernador/a' : categoria.categoria === 'senadores' ? 'Senadores/as' : categoria.categoria === 'intendente' ? 'Intendente/a' : 'Concejales'}</h5>
                                <div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:10,marginBottom:10}}>
                                  <label>Votos en blanco<input type="number" min="0" step="1" value={String(categoria.blancos)} onChange={(e) => setEdicionEscrutinioAdmin((actual: any) => ({...actual,votosCategorias:actual.votosCategorias.map((c: any) => c.id===categoria.id?{...c,blancos:e.target.value}:c)}))} /></label>
                                  <label>Votos nulos<input type="number" min="0" step="1" value={String(categoria.nulos)} onChange={(e) => setEdicionEscrutinioAdmin((actual: any) => ({...actual,votosCategorias:actual.votosCategorias.map((c: any) => c.id===categoria.id?{...c,nulos:e.target.value}:c)}))} /></label>
                                </div>
                                {(categoria.filas || []).map((fila: any) => (
                                  <label key={fila.id} style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) 110px',alignItems:'center',gap:12,padding:'7px 0',borderBottom:'1px solid #dce7ec'}}>
                                    <span>{fila.nombre}{fila.sigla ? ' · '+fila.sigla : ''}</span>
                                    <input aria-label={'Votos de '+fila.nombre} type="number" min="0" step="1" value={String(fila.votos)} onChange={(e) => setEdicionEscrutinioAdmin((actual: any) => ({...actual,votosCategorias:actual.votosCategorias.map((c: any) => c.id===categoria.id?{...c,filas:c.filas.map((f: any)=>f.id===fila.id?{...f,votos:e.target.value}:f)}:c)}))} />
                                  </label>
                                ))}
                              </section>
                            ))}
                            <div style={{display:'flex',gap:10,justifyContent:'flex-end',flexWrap:'wrap'}}>
                              <button className="e27-white-button" disabled={guardandoEdicionEscrutinioAdmin} onClick={() => setEdicionEscrutinioAdmin(null)}>Cancelar</button>
                              <button className="e27-review-approve" disabled={guardandoEdicionEscrutinioAdmin} onClick={() => void guardarEdicionEscrutinioAdmin()}>{guardandoEdicionEscrutinioAdmin ? 'Guardando…' : 'Guardar correcciones'}</button>
                            </div>
                          </section>
                        </div>
                      )}
                      {pestanaEscrutinio === 'publicados' && (
                        <section className="e27-panel e27-published-dashboard">
                          {(() => {
                            const escuelasPorId = new Map(colegiosPublicos.map((colegio) => [colegio.id, colegio]));
                            const mesasPorCircuito: Record<string, Mesa[]> = {};
                            for (const mesa of mesasPublicas) {
                              const circuito = String(escuelasPorId.get(mesa.colegio_id)?.circuito || '').trim();
                              if (!circuito) continue;
                              (mesasPorCircuito[circuito] ||= []).push(mesa);
                            }
                            const reportesPorMesa = new Map<string, any>();
                            for (const reporte of reportesEscrutinioPublicos) reportesPorMesa.set(String(reporte.mesa_id), reporte);
                            const circuitos = [...new Set([...CIRCUITOS_ELECTORALES, ...Object.keys(mesasPorCircuito)])].sort((a,b) => a.localeCompare(b,'es',{numeric:true}));
                            const calcularResultados = (codigo?: string) => {
                              const categorias: Record<string, any> = {};
                              let mesasPublicadas=0;
                              const mesasDelAmbito = codigo ? (mesasPorCircuito[codigo] || []) : mesasPublicas;
                              const campoCandidato: Record<string,string> = { gobernador:'candidato_gobernador', senadores:'candidato_senador', intendente:'candidato_intendente', concejales:'candidato_concejal' };
                              for (const mesa of mesasDelAmbito) {
                                const reporte = reportesPorMesa.get(String(mesa.id)); if (!reporte) continue; mesasPublicadas++;
                                for (const categoria of reporte.elecciones_escrutinio_categorias || []) {
                                  const clave=String(categoria.categoria); const destino=categorias[clave] ||= {partidos:{},blancos:0,nulos:0,total:0};
                                  destino.blancos+=Number(categoria.votos_blancos||0); destino.nulos+=Number(categoria.votos_nulos||0);
                                  for (const fila of categoria.elecciones_escrutinio_categoria_votos || []) {
                                    const pr=Array.isArray(fila.elecciones_partidos)?fila.elecciones_partidos[0]:fila.elecciones_partidos;
                                    const lr=Array.isArray(fila.elecciones_listas)?fila.elecciones_listas[0]:fila.elecciones_listas;
                                    const votos=Number(fila.votos||0);
                                    if (lr || pr) {
                                      const partidoId=String(fila.partido_id||pr?.id||lr?.partido_id||fila.lista_id||'sin-partido');
                                      const partido=destino.partidos[partidoId] ||= {nombre:pr?.nombre||lr?.partido_nombre||'Partido',color:pr?.color||'#168eae',candidato:pr?.[campoCandidato[clave]]||'',votos:0,listas:{}};
                                      partido.votos+=votos;
                                      if (lr) {
                                        const listaId=String(fila.lista_id||lr.id);
                                        const lista=partido.listas[listaId] ||= {nombre:lr.nombre,sigla:lr.sigla,candidato:lr[campoCandidato[clave]]||lr.candidato_principal||'',color:lr.color||'#7c3aed',votos:0};
                                        lista.votos+=votos;
                                      }
                                    }
                                  }
                                }
                              }
                              for (const dato of Object.values(categorias)) dato.total=Object.values(dato.partidos).reduce((sum:any,p:any)=>sum+p.votos,0)+dato.blancos+dato.nulos;
                              return {mesasPublicadas,mesasTotales:mesasDelAmbito.length,porcentajeMesas:mesasDelAmbito.length?mesasPublicadas/mesasDelAmbito.length*100:0,categorias};
                            };
                            const municipal = calcularResultados();
                            const seleccionado = circuitoDashboard;
                            const detalle = seleccionado ? calcularResultados(seleccionado) : municipal;
                            const ambito = seleccionado ? `Circuito ${seleccionado}` : 'La Matanza';
                            return <>
                              <div className="e27-published-heading">
                                <div><span className="e27-kicker">SEGUIMIENTO DEL ESCRUTINIO</span><h3>Avance de resultados publicados</h3><p>Conteo exclusivo de mesas con escrutinio aprobado y publicado.</p></div>
                                <label className="e27-dashboard-filter">Consultar
                                  <select value={circuitoDashboard} onChange={(e) => setCircuitoDashboard(e.target.value)}>
                                    <option value="">La Matanza · Total municipal</option>
                                    {circuitos.map((circuito) => <option key={circuito} value={circuito}>Circuito {circuito}</option>)}
                                  </select>
                                </label>
                              </div>
                              <div className="e27-published-summary">
                                <article className="is-municipal"><small>LA MATANZA · AVANCE GENERAL</small><strong>{municipal.porcentajeMesas.toFixed(1)}%</strong><b>{numeroAR(municipal.mesasPublicadas)} / {numeroAR(municipal.mesasTotales)} mesas publicadas</b><div className="e27-published-track"><span style={{width:`${municipal.porcentajeMesas}%`}} /></div></article>
                                <article><small>{ambito.toUpperCase()} · AVANCE</small><strong>{detalle.porcentajeMesas.toFixed(1)}%</strong><b>{numeroAR(detalle.mesasPublicadas)} / {numeroAR(detalle.mesasTotales)} mesas publicadas</b><div className="e27-published-track"><span style={{width:`${detalle.porcentajeMesas}%`}} /></div></article>
                              </div>
                              <div className="e27-published-circuits">
                                <div className="e27-published-section-title"><div><span className="e27-kicker">AVANCE TERRITORIAL</span><h4>Mesas publicadas por circuito</h4></div><small>{circuitos.length} circuitos</small></div>
                                <div className="e27-published-circuit-grid">
                                  {circuitos.map((codigo) => {
                                    const dato = calcularResultados(codigo);
                                    return <button type="button" key={codigo} className={`e27-published-circuit ${seleccionado===codigo?'is-selected':''}`} onClick={() => setCircuitoDashboard(codigo)}>
                                      <span>CIRCUITO {codigo}</span><strong>{dato.porcentajeMesas.toFixed(1)}%</strong><b>{numeroAR(dato.mesasPublicadas)} / {numeroAR(dato.mesasTotales)} mesas</b><i><span style={{width:`${dato.porcentajeMesas}%`}} /></i>
                                    </button>;
                                  })}
                                </div>
                              </div>
                              <div className="e27-published-results">
                                <div className="e27-published-section-title"><div><span className="e27-kicker">RESULTADOS DEL ESCRUTINIO</span><h4>{ambito}</h4></div><small>{numeroAR(detalle.mesasPublicadas)} mesas computadas</small></div>
                                {detalle.mesasPublicadas === 0 ? <div className="e27-empty-state"><strong>Todavía no hay escrutinios publicados en {ambito}</strong><span>Los resultados aparecerán acá a medida que la administración apruebe y publique las mesas.</span></div> : <>
                                  <div className="e27-dashboard-category-tabs" role="group" aria-label="Cargo electoral">
                                    {(['gobernador','senadores','intendente','concejales'] as const).map((categoria) => <button type="button" key={categoria} className={categoriaDashboard===categoria?'is-active':''} onClick={()=>setCategoriaDashboard(categoria)}>{categoria==='gobernador'?'Gobernador':categoria==='senadores'?'Senadores':categoria==='intendente'?'Intendente':'Concejales'}</button>)}
                                  </div>
                                  {(() => {
                                    const categoria=detalle.categorias[categoriaDashboard] || {partidos:{},blancos:0,nulos:0,total:0};
                                    const fuerzas=Object.values(categoria.partidos).sort((x:any,y:any)=>y.votos-x.votos);
                                    return <><div className="e27-published-vote-total"><span>TOTAL DE VOTOS · {categoriaDashboard.toUpperCase()}</span><strong>{numeroAR(categoria.total)}</strong><small>Blancos: {numeroAR(categoria.blancos)} · Nulos: {numeroAR(categoria.nulos)}</small></div>
                                    <div className="e27-published-party-list">{fuerzas.map((f:any,index:number)=>{
                                      const listas=Object.values(f.listas||{}).sort((a:any,b:any)=>b.votos-a.votos);
                                      return <article className="e27-published-party-group" key={f.nombre+'-'+index}>
                                        <div className="e27-published-party"><i style={{background:f.color}}/><span>{f.nombre}{f.candidato && <small>Candidato/a: {f.candidato}</small>}<small>{numeroAR(f.votos)} votos del partido</small></span><strong>{numeroAR(f.votos)}</strong><b>{categoria.total?(f.votos/categoria.total*100).toFixed(2):'0.00'}%</b></div>
                                        {listas.length>0 ? <div className="e27-published-list-breakdown">{listas.map((lista:any,li:number)=><div className="e27-published-list-row" key={lista.nombre+'-'+li}><span><strong>{lista.nombre}</strong>{lista.sigla ? ' · '+lista.sigla : ''}{lista.candidato && <small>Candidato/a: {lista.candidato}</small>}</span><b>{numeroAR(lista.votos)} votos</b><strong>{categoria.total?(lista.votos/categoria.total*100).toFixed(2):'0.00'}%</strong></div>)}</div> : null}
                                      </article>;
                                    })}
                                    <div className="e27-published-party is-neutral"><i/><span>Voto en blanco</span><strong>{numeroAR(categoria.blancos)}</strong><b>{categoria.total?(categoria.blancos/categoria.total*100).toFixed(2):'0.00'}%</b></div>
                                    <div className="e27-published-party is-neutral"><i/><span>Voto nulo</span><strong>{numeroAR(categoria.nulos)}</strong><b>{categoria.total?(categoria.nulos/categoria.total*100).toFixed(2):'0.00'}%</b></div></div></>;
                                  })()}
                                </>}
                              </div>
                            </>;
                          })()}
                        </section>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              <section className="e27-assignment-banner">
                <div className="e27-responsable-section-heading">
                  <div>
                    <span className="e27-kicker">TUS ESTABLECIMIENTOS ASIGNADOS</span>
                    <h2>Tu lugar de trabajo</h2>
                    <p>Estos son los establecimientos vinculados a tu cuenta.</p>
                  </div>
                  <span className="e27-assignment-status">Asignación activa</span>
                </div>
                <div className="e27-assignment-cards">
                  {colegios.map((c) => (
                    <article className="e27-assignment-card" key={c.id}>
                      <span className="e27-assignment-icon" aria-hidden="true">⌂</span>
                      <div className="e27-assignment-card-copy">
                        <small>ESTABLECIMIENTO ASIGNADO</small>
                        <strong>{c.nombre}</strong>
                        <span className="e27-circuit-chip">Circuito {c.circuito || 'A confirmar'}</span>
                      </div>
                    </article>
                  ))}
                </div>
                <p className="e27-assignment-note">El sistema ya reconoce tus asignaciones. No necesitás elegir colegio ni circuito al realizar una carga.</p>
              </section>
              {mensaje && <div className="e27-feedback">{mensaje}</div>}
              <section className="e27-panel e27-responsable-mesas-panel">
                <div className="e27-responsable-section-heading e27-mesas-heading">
                  <div>
                    <span className="e27-kicker">MESAS ASIGNADAS</span>
                    <h2>Elegí qué información necesitás cargar</h2>
                    <p>Seleccioná una de las acciones disponibles para cada mesa.</p>
                  </div>
                  <span className="e27-mesas-count">{mesas.length} {mesas.length === 1 ? 'mesa asignada' : 'mesas asignadas'}</span>
                </div>
                <div className="e27-mesa-grid">
                  {mesas.map((mesa) => {
                    const colegio = colegioPorId[mesa.colegio_id];
                    return (
                      <article className="e27-mesa-card" key={mesa.id}>
                        <div className="e27-mesa-card-topline">
                          <span className="e27-mesa-card-label">MESA ELECTORAL</span>
                          <span className="e27-mesa-number">{mesa.numero}</span>
                        </div>
                        <div className="e27-mesa-card-details">
                          <strong>{colegio?.nombre || 'Colegio asignado'}</strong>
                          <span>{mesa.electores_habilitados > 0 ? `${mesa.electores_habilitados.toLocaleString('es-AR')} electores habilitados` : 'Pendiente: informar electores habilitados'}</span>
                        </div>
                        {mesa.electores_habilitados > 0 && mesaEditandoElectores !== mesa.id ? (
                          <div className="e27-electors-saved">
                            <div>
                              <span>Electores habilitados guardados</span>
                              <strong>{mesa.electores_habilitados.toLocaleString('es-AR')}</strong>
                            </div>
                            <span className="e27-saved-tag">Guardado</span>
                            <button
                              type="button"
                              className="e27-edit-saved-button"
                              onClick={() => {
                                setElectoresPorMesa((actuales) => ({ ...actuales, [mesa.id]: String(mesa.electores_habilitados) }));
                                setMesaEditandoElectores(mesa.id);
                              }}
                            >Editar</button>
                          </div>
                        ) : (
                          <div className="e27-responsable-electors-editor is-editing">
                            <label>Electores habilitados reales de esta mesa
                              <input
                                type="number"
                                min="1"
                                step="1"
                                inputMode="numeric"
                                value={electoresPorMesa[mesa.id] ?? ''}
                                onChange={(e) => setElectoresPorMesa((actuales) => ({ ...actuales, [mesa.id]: e.target.value }))}
                                placeholder="Ingresá la cantidad real"
                              />
                            </label>
                            <div className="e27-electors-editor-actions">
                              <button
                                type="button"
                                className="e27-save-electors-button"
                                onClick={() => { void guardarElectoresMesa(mesa); }}
                                disabled={guardandoElectoresMesa === mesa.id}
                              >
                                {guardandoElectoresMesa === mesa.id ? 'Guardando…' : mesa.electores_habilitados > 0 ? 'Guardar cambios' : 'Guardar electores'}
                              </button>
                              {mesa.electores_habilitados > 0 && (
                                <button
                                  type="button"
                                  className="e27-edit-saved-button"
                                  onClick={() => {
                                    setMesaEditandoElectores(null);
                                    setElectoresPorMesa((actuales) => ({ ...actuales, [mesa.id]: String(mesa.electores_habilitados) }));
                                  }}
                                >Cancelar</button>
                              )}
                            </div>
                          </div>
                        )}
                        <div className="e27-mesa-actions">
                          <button type="button" className="e27-action-button e27-action-participacion" disabled={mesa.electores_habilitados < 1} onClick={() => { void abrirCarga(mesa, 'participacion'); }}>
                            <span className="e27-action-icon" aria-hidden="true">◷</span>
                            <span className="e27-action-copy"><strong>Cargar participación</strong><small>{mesa.electores_habilitados > 0 ? 'Registrar cantidad de votantes' : 'Primero informá y guardá los electores'}</small></span>
                            <span className="e27-action-arrow" aria-hidden="true">→</span>
                          </button>
                          <button type="button" className="e27-action-button e27-action-escrutinio" onClick={() => { void abrirCarga(mesa, 'escrutinio'); }}>
                            <span className="e27-action-icon" aria-hidden="true">▤</span>
                            <span className="e27-action-copy"><strong>Cargar escrutinio</strong><small>{modalidadElectoral === 'paso' ? 'Registrar votos por lista y candidato' : 'Registrar votos por partido'}</small></span>
                            <span className="e27-action-arrow" aria-hidden="true">→</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {mesas.length === 0 && <div className="e27-empty-state"><strong>No tenés mesas asignadas</strong><span>Pedile al Administrador General que revise tu asignación de colegio y mesas.</span></div>}
              </section>
            </>
          )}

          {tipoCarga && mesaActiva && (
            <div
              className="e27-capture-overlay"
              role="presentation"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget && !cargando) {
                  setTipoCarga(null);
                  setMesaActiva(null);
                  setMensaje('');
                }
              }}
            >
              <section className="e27-panel e27-capture-panel e27-responsable-capture-panel" role="dialog" aria-modal="true" aria-labelledby="e27-capture-title">
              <div className="e27-capture-heading">
                <div>
                  <span className="e27-kicker">CARGA ASOCIADA AUTOMÁTICAMENTE</span>
                  <h2 id="e27-capture-title">{tipoCarga === 'participacion' ? 'Registrar participación' : 'Cargar escrutinio final'} · Mesa {mesaActiva.numero}</h2>
                  <p>{colegioPorId[mesaActiva.colegio_id]?.nombre} · Circuito {colegioPorId[mesaActiva.colegio_id]?.circuito || '—'}</p>
                </div>
                <button type="button" className="e27-white-button e27-white-button-outline" onClick={() => { setTipoCarga(null); setMesaActiva(null); setMensaje(''); }}>Cerrar carga</button>
              </div>

              {tipoCarga === 'participacion' ? (
                <form className="e27-participation-form" onSubmit={enviarParticipacion}>
                  <div className="e27-participation-layout">
                    <div className="e27-participation-main">
                      <div className="e27-electors-card">
                        <span className="e27-electors-icon" aria-hidden="true">♙</span>
                        <div>
                          <small>ELECTORES HABILITADOS EN ESTA MESA</small>
                          <strong>{electoresMesaActiva.toLocaleString('es-AR')}</strong>
                          <span>Este total corresponde a la mesa asignada.</span>
                        </div>
                      </div>

                      {franjasGuardadas[franjaHora] !== undefined && !franjaEditando ? (
                        <div className="e27-participation-saved-card">
                          <div className="e27-participation-saved-copy">
                            <span>Registro guardado · {franjaHora}</span>
                            <strong>{Number(franjasGuardadas[franjaHora]).toLocaleString('es-AR')} personas votaron</strong>
                            {horaPreviaSeleccionada && franjasGuardadas[horaPreviaSeleccionada] !== undefined && (
                              <small>Registro anterior ({horaPreviaSeleccionada}): {Number(franjasGuardadas[horaPreviaSeleccionada]).toLocaleString('es-AR')} personas</small>
                            )}
                          </div>
                          <button
                            type="button"
                            className="e27-edit-saved-button"
                            onClick={() => {
                              setFranjaEditando(true);
                              setVotantes(franjasGuardadas[franjaHora]);
                              setMensaje('');
                            }}
                          >Editar</button>
                        </div>
                      ) : (
                        <>
                          <label className="e27-voters-field">
                            <span>¿Cuántas personas votaron hasta este horario?</span>
                            <input
                              type="number"
                              min="0"
                              max={electoresMesaActiva}
                              step="1"
                              inputMode="numeric"
                              value={votantes}
                              onChange={(e) => setVotantes(e.target.value)}
                              placeholder="Ejemplo: 175"
                              required
                            />
                            <small>
                              {franjaEditando
                                ? 'Estás corrigiendo un registro guardado. Se validará contra los acumulados anterior y siguiente.'
                                : 'Ingresá el total acumulado de votantes hasta este horario.'}
                            </small>
                          </label>
                          <button className="e27-save-participation" type="submit" disabled={cargando || cargandoFranjas || !votantes.trim()}>
                            {cargando
                              ? 'Guardando registro…'
                              : franjaEditando
                                ? `Guardar corrección de las ${franjaHora}`
                                : `Guardar acumulado de las ${franjaHora}`}
                          </button>
                        </>
                      )}
                    </div>

                    <aside className="e27-participation-meter" aria-live="polite">
                      <span>PARTICIPACIÓN DE LA MESA</span>
                      <strong>{porcentajeParticipacionRedondeado}%</strong>
                      <div className="e27-progress-track">
                        <div className="e27-progress-fill" style={{ width: `${porcentajeParticipacionActual}%` }} />
                      </div>
                      <b>{(Number.isFinite(votantesActuales) ? votantesActuales : 0).toLocaleString('es-AR')} de {electoresMesaActiva.toLocaleString('es-AR')}</b>
                      <small>{hayValorEnEdicion ? `Porcentaje calculado para las ${franjaHora}` : ultimoHorarioGuardado ? `Último registro guardado: ${ultimoHorarioGuardado}` : 'Ingresá los votantes para calcular el porcentaje'}</small>
                    </aside>
                  </div>

                  <div className="e27-hours-section">
                    <div className="e27-hours-heading">
                      <div>
                        <span className="e27-kicker">CONTROL HORARIO</span>
                        <h3>Seleccioná el horario del reporte</h3>
                        <p>Jornada electoral: de 08:00 a 18:00. Podés guardar un acumulado por cada horario.</p>
                      </div>
                      {cargandoFranjas && <span className="e27-loading-hours">Consultando registros guardados…</span>}
                    </div>
                    <div className="e27-hours-grid e27-hours-sequential-grid">
                      {HORARIOS_PARTICIPACION.map((hora, index) => {
                        const guardado = franjasGuardadas[hora] !== undefined;
                        const seleccionado = franjaHora === hora;
                        const primeraPendiente = indiceSiguienteFranja >= 0 ? HORARIOS_PARTICIPACION[indiceSiguienteFranja] : '';
                        const habilitado = guardado || hora === primeraPendiente;
                        const horaAnteriorConDato = HORARIOS_PARTICIPACION.slice(0, index).reverse().find((item) => franjasGuardadas[item] !== undefined);
                        return (
                          <article
                            key={hora}
                            className={`e27-hour-card ${guardado ? 'is-saved' : ''} ${seleccionado ? 'is-selected' : ''} ${!habilitado ? 'is-locked' : ''}`}
                          >
                            <div className="e27-hour-card-top">
                              <strong>{hora}</strong>
                              {guardado ? <span className="e27-saved-tag">Guardado</span> : !habilitado ? <span className="e27-locked-tag">Bloqueado</span> : <span className="e27-next-tag">Siguiente</span>}
                            </div>
                            {guardado ? (
                              <div className="e27-hour-saved-values">
                                <b>{Number(franjasGuardadas[hora]).toLocaleString('es-AR')} votantes</b>
                                {horaAnteriorConDato && (
                                  <small>Anterior ({horaAnteriorConDato}): {Number(franjasGuardadas[horaAnteriorConDato]).toLocaleString('es-AR')}</small>
                                )}
                              </div>
                            ) : (
                              <small>{habilitado ? 'Listo para cargar' : 'Completá los horarios anteriores'}</small>
                            )}
                            <button
                              type="button"
                              className={`e27-hour-edit-button ${guardado ? 'is-edit' : ''}`}
                              disabled={!habilitado}
                              aria-pressed={seleccionado}
                              onClick={() => seleccionarFranja(hora)}
                            >
                              {guardado ? seleccionado ? 'Registro seleccionado' : 'Ver registro' : habilitado ? 'Cargar horario' : 'No disponible'}
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                </form>
              ) : (
                <div className="e27-scrutiny-workflow">
                  {votantesUltimoRegistro === null ? (
                    <div className="e27-scrutiny-blocked">
                      <strong>Primero cargá la participación de esta mesa</strong>
                      <span>Para habilitar el escrutinio necesitamos el último acumulado de votantes guardado en la mesa.</span>
                    </div>
                  ) : (
                    <>
                      <div className="e27-scrutiny-turnout-card">
                        <div>
                          <small>PARTICIPACIÓN REGISTRADA · {horaUltimoRegistro || 'ÚLTIMO HORARIO'}</small>
                          <strong>{votantesUltimoRegistro.toLocaleString('es-AR')} <span>personas votaron</span></strong>
                          <span>Sobre {electoresMesaActiva.toLocaleString('es-AR')} electores habilitados</span>
                        </div>
                        <div className="e27-turnout-ratio">
                          <strong>{electoresMesaActiva ? Math.round(votantesUltimoRegistro / electoresMesaActiva * 100) : 0}%</strong>
                          <small>de participación</small>
                        </div>
                      </div>

                      {escrutinioGuardado && !escrutinioEditando ? (
                        <div className="e27-scrutiny-saved-card">
                          <div className="e27-scrutiny-saved-heading">
                            <div>
                              <span className="e27-saved-tag">Escrutinio guardado</span>
                              <strong>Resultados registrados</strong>
                              <small>{escrutinioGuardado.estado === 'publicado' ? 'Publicado' : 'En revisión de la administración'}</small>
                            </div>
                            <div className="e27-scrutiny-total">
                              <small>Total escrutado</small>
                              <strong>{(Object.values(escrutinioGuardado.votos_partidos).reduce((a, b) => a + b, 0) + escrutinioGuardado.votos_blancos + escrutinioGuardado.votos_nulos).toLocaleString('es-AR')}</strong>
                            </div>
                          </div>
                          <div className="e27-scrutiny-saved-parties">
                            {partidos.map((partido) => (
                              <div key={partido.id}>
                                <span><i style={{ background: partido.color }} />{partido.nombre}</span>
                                <strong>{Number(escrutinioGuardado.votos_partidos[partido.id] ?? 0).toLocaleString('es-AR')}</strong>
                              </div>
                            ))}
                            <div><span>Votos en blanco</span><strong>{escrutinioGuardado.votos_blancos.toLocaleString('es-AR')}</strong></div>
                            <div><span>Votos nulos</span><strong>{escrutinioGuardado.votos_nulos.toLocaleString('es-AR')}</strong></div>
                          </div>
                          {escrutinioDeOtraCuenta ? (
                            <p>Este reporte pertenece a otra cuenta. Para editarlo, solicitá al Administrador General que revise la asignación.</p>
                          ) : (
                            <button type="button" className="e27-edit-saved-button" onClick={() => setEscrutinioEditando(true)}>Editar escrutinio</button>
                          )}
                        </div>
                      ) : (
                        <form className="e27-capture-form e27-scrutiny-form" onSubmit={enviarEscrutinio}>
                          <div className="e27-scrutiny-intro">
                            <strong>{escrutinioGuardado ? 'Editar escrutinio guardado' : 'Cargar resultados de la mesa'}</strong>
                            <span>{modalidadElectoral === 'paso' ? 'Ingresá los votos obtenidos por cada lista. El sistema sumará automáticamente los votos de las listas para obtener el total de cada partido.' : 'Ingresá los votos obtenidos por cada partido.'} La suma de votos, blancos y nulos no puede superar las personas que votaron.</span>
                          </div>
                          <div className="e27-scrutiny-live-total">
                            <span>Votantes registrados: <strong>{votantesUltimoRegistro.toLocaleString('es-AR')}</strong></span>
                            {totalesPorCategoria.map((item) => <span key={item.categoria}>{item.categoria === 'gobernador' ? 'Gobernador' : item.categoria === 'senadores' ? 'Senadores' : item.categoria === 'intendente' ? 'Intendente' : 'Concejales'}: <strong>{item.total.toLocaleString('es-AR')} votos · {item.disponibles.toLocaleString('es-AR')} disponibles</strong></span>)}
                          </div>
                          <div className="e27-multicategory-table-wrap">
                            <table className="e27-multicategory-table">
                              <thead><tr><th>Fuerza</th><th>Gob.</th><th>Sen.</th><th>Int.</th><th>Con.</th></tr></thead>
                              <tbody>
                                {(modalidadElectoral === 'paso'
                                  ? listasElectorales.filter((lista) => lista.activo).slice().sort((a, b) => {
                                      const numeroLista = (lista: any) => {
                                        const coincidencia = String(lista.nombre || '').match(/\d+/) || String(lista.sigla || '').match(/\\d+/);
                                        return coincidencia ? Number(coincidencia[0]) : Number.MAX_SAFE_INTEGER;
                                      };
                                      const diferencia = numeroLista(a) - numeroLista(b);
                                      if (diferencia !== 0) return diferencia;
                                      const partidoA = partidos.find((p) => p.id === a.partido_id)?.nombre || '';
                                      const partidoB = partidos.find((p) => p.id === b.partido_id)?.nombre || '';
                                      return partidoA.localeCompare(partidoB, 'es');
                                    })
                                  : partidos.filter((partido) => partido.activo)).map((item: any) => {
                                  const id = item.id;
                                  const nombre = modalidadElectoral === 'paso' ? item.nombre : item.nombre;
                                  const subtitulo = modalidadElectoral === 'paso' ? (partidos.find((p) => p.id === item.partido_id)?.nombre || '') : '';
                                  return <tr key={id}>
                                    <th scope="row"><span className="e27-matrix-party"><i style={{background:item.color}} />{nombre}{subtitulo && <small>{subtitulo} · {item.sigla}</small>}</span></th>
                                    {(['gobernador','senadores','intendente','concejales'] as const).map((categoria) => <td key={categoria}><input aria-label={`${nombre}, ${categoria}`} type="number" min="0" max={votantesUltimoRegistro} step="1" inputMode="numeric" value={votosPorCategoria[categoria]?.[id] ?? ''} onChange={(event) => setVotosPorCategoria((old) => ({...old,[categoria]:{...(old[categoria] || {}),[id]:event.target.value}}))} placeholder="0" required /></td>)}
                                  </tr>;
                                })}
                                <tr className="e27-matrix-neutral e27-matrix-other-forces"><th scope="row">Otras fuerzas <small>Remanente automático</small></th>{(['gobernador','senadores','intendente','concejales'] as const).map((categoria) => {
                                  const votosCargados = modalidadElectoral === 'paso'
                                    ? listasElectorales.filter((lista) => lista.activo).reduce((total, lista) => total + (Number(votosPorCategoria[categoria]?.[lista.id] || 0) || 0), 0)
                                    : partidos.filter((partido) => partido.activo).reduce((total, partido) => total + (Number(votosPorCategoria[categoria]?.[partido.id] || 0) || 0), 0);
                                  const restante = Math.max(0, Number(votantesUltimoRegistro || 0) - votosCargados - (Number(blancosPorCategoria[categoria] || 0) || 0) - (Number(nulosPorCategoria[categoria] || 0) || 0));
                                  return <td key={categoria}><output aria-label={`Otras fuerzas, ${categoria}`}>{restante.toLocaleString('es-AR')}</output></td>;
                                })}</tr>
                                <tr className="e27-matrix-neutral"><th scope="row">Votos en blanco</th>{(['gobernador','senadores','intendente','concejales'] as const).map((categoria) => <td key={categoria}><input aria-label={`Votos en blanco, ${categoria}`} type="number" min="0" max={votantesUltimoRegistro} step="1" inputMode="numeric" value={blancosPorCategoria[categoria] ?? '0'} onChange={(event) => setBlancosPorCategoria((old) => ({...old,[categoria]:event.target.value}))} /></td>)}</tr>
                                <tr className="e27-matrix-neutral"><th scope="row">Votos nulos</th>{(['gobernador','senadores','intendente','concejales'] as const).map((categoria) => <td key={categoria}><input aria-label={`Votos nulos, ${categoria}`} type="number" min="0" max={votantesUltimoRegistro} step="1" inputMode="numeric" value={nulosPorCategoria[categoria] ?? '0'} onChange={(event) => setNulosPorCategoria((old) => ({...old,[categoria]:event.target.value}))} /></td>)}</tr>
                              </tbody>
                            </table>
                          </div>
                          <div className="e27-multicategory-totals">
                            {(['gobernador','senadores','intendente','concejales'] as const).map((categoria) => {
                              const fuerzas = Object.values(votosPorCategoria[categoria] || {}).reduce((sum, value) => sum + (Number(value) || 0), 0);
                              const total = fuerzas + Number(blancosPorCategoria[categoria] || 0) + Number(nulosPorCategoria[categoria] || 0);
                              return <div key={categoria}><span>{categoria === 'gobernador' ? 'Gobernador' : categoria === 'senadores' ? 'Senadores' : 'Intendente'}</span><strong>{total.toLocaleString('es-AR')} / {votantesUltimoRegistro.toLocaleString('es-AR')}</strong><small>{Math.max(0,votantesUltimoRegistro-total).toLocaleString('es-AR')} disponibles</small></div>;
                            })}
                          </div>
                          <div className="e27-acta-upload">
                            <div><strong>Foto del acta de escrutinio</strong><span>Adjuntá una imagen completa, nítida y legible. Formatos JPG, PNG o WEBP · Máximo 10 MB.</span></div>
                            <label className="e27-acta-file-label">
                              <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(event) => setFotoActa(event.target.files?.[0] || null)} />
                              <span>{fotoActa ? `✓ ${fotoActa.name}` : escrutinioGuardado ? 'Reemplazar foto del acta' : 'Seleccionar foto del acta'}</span>
                            </label>
                            {fotoActa && <small>{(fotoActa.size / 1024 / 1024).toFixed(2)} MB · Foto lista para enviar</small>}
                            {escrutinioGuardado && !fotoActa && <small>El reporte ya está guardado. Adjuntá una nueva foto si querés reemplazar el acta.</small>}
                          </div>
                          {escrutinioSuperaParticipacion && (
                            <div className="e27-scrutiny-warning" role="alert">
                              <strong>No se puede guardar el escrutinio</strong>
                              <span>La suma de los votos supera las {votantesUltimoRegistro.toLocaleString('es-AR')} personas que votaron en esta mesa.</span>
                            </div>
                          )}
                          {escrutinioGuardado && (
                            <button type="button" className="e27-edit-saved-button" onClick={() => {
                              setEscrutinioEditando(false);
                              setVotos(Object.fromEntries(Object.entries(modalidadElectoral === 'paso' ? (escrutinioGuardado.votos_listas || {}) : escrutinioGuardado.votos_partidos).map(([id, cantidad]) => [id, String(cantidad)])));
                              setBlancos(String(escrutinioGuardado.votos_blancos));
                              setNulos(String(escrutinioGuardado.votos_nulos));
                              setMensaje('');
                            }}>Cancelar edición</button>
                          )}
                          <button className="e27-save-participation" type="submit" disabled={cargando || escrutinioDeOtraCuenta || escrutinioSuperaParticipacion}>
                            {cargando ? 'Guardando escrutinio…' : escrutinioGuardado ? 'Guardar correcciones y reenviar a revisión' : 'Enviar escrutinio a revisión'}
                          </button>
                        </form>
                      )}
                    </>
                  )}
                </div>
              )}
              {mensaje && <div className="e27-feedback e27-capture-feedback" role="status">{mensaje}</div>}
              </section>
            </div>
          )}
        </div>
      )}

      {mostrarLogin && (
        <div className="e27-login-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setMostrarLogin(false); }}>
          <form className="e27-login-modal" onSubmit={iniciarSesion}>
            <button type="button" className="e27-login-close" onClick={() => setMostrarLogin(false)}>×</button>
            <span className="e27-kicker">ACCESO RESTRINGIDO</span>
            <h2>Acceso a Elecciones 2027</h2>
            <p>Primero elegí el tipo de acceso. El sistema verificará que tu cuenta tenga ese rol asignado.</p>
            <div className="e27-login-roles">
              <button type="button" className={rolElegido === 'administrador_general' ? 'selected' : ''} onClick={() => { setRolElegido('administrador_general'); setError(''); }}>
                <strong>Administración General</strong><small>Validación y control central</small>
              </button>
              <button type="button" className={rolElegido === 'responsable_escuela' ? 'selected' : ''} onClick={() => { setRolElegido('responsable_escuela'); setError(''); }}>
                <strong>Responsable de Escuela</strong><small>Carga de participación y escrutinio</small>
              </button>
            </div>
            <label>Correo electrónico<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></label>
            <label>Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
            {error && <div className="e27-login-error">{error}</div>}
            <button className="e27-white-button" type="submit" disabled={cargando}>{cargando ? 'Ingresando…' : 'Ingresar'}</button>
            <button type="button" className="e27-forgot" onClick={async () => {
              if (!email.trim()) { setError('Ingresá tu correo para recibir el enlace de recuperación.'); return; }
              const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).toString() });
              setError(resetError ? resetError.message : 'Si el correo está registrado, recibirás un enlace para recuperar la contraseña.');
            }}>Olvidé mi contraseña</button>
          </form>
        </div>
      )}
    </section>
  );
}