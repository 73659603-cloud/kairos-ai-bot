function generarGraficoProgreso(userData) {
  const m = userData.metricas_rendimiento || {};
  const modulos = userData.modulos || {};

  const cumplidos = m.cumplidos || 0;
  const parciales = m.parciales || 0;
  const fallidos = m.fallidos || 0;
  const totalDias = cumplidos + parciales + fallidos;

  const porcentaje = totalDias > 0
    ? Math.round(((cumplidos + (parciales * 0.5)) / totalDias) * 100)
    : null;

  const etiquetas = [];
  const valores = [];
  const colores = [];

  if (porcentaje !== null) {
    etiquetas.push(`Jornadas (${totalDias}d)`);
    valores.push(porcentaje);
    colores.push('#3b82f6');
  }

  const calOk = m.dias_calorias_ok ?? m.dias_deficit_ok ?? 0;
  const calFallo = m.dias_calorias_fallo ?? m.dias_deficit_fallo ?? 0;

  const definicionModulos = [
    { key: 'calorias', label: 'Calorías', ok: calOk, fallo: calFallo, color: '#10b981' },
    { key: 'proteina', label: 'Proteína', ok: m.dias_proteina_ok || 0, fallo: m.dias_proteina_fallo || 0, color: '#f59e0b' },
    { key: 'agua', label: 'Agua', ok: m.dias_agua_ok || 0, fallo: m.dias_agua_fallo || 0, color: '#06b6d4' },
    { key: 'ejercicio', label: 'Ejercicio', ok: m.dias_ejercicio_ok || 0, fallo: m.dias_ejercicio_fallo || 0, color: '#8b5cf6' },
    { key: 'sueno', label: 'Sueño', ok: m.dias_sueno_ok || 0, fallo: m.dias_sueno_fallo || 0, color: '#6366f1' },
    { key: 'lectura', label: 'Lectura', ok: m.dias_lectura_ok || 0, fallo: m.dias_lectura_fallo || 0, color: '#14b8a6' },
    { key: 'bloques', label: 'Enfoque', ok: m.dias_bloques_ok || 0, fallo: m.dias_bloques_fallo || 0, color: '#ec4899' }
  ];

  let tieneModulosConDatos = false;
  for (const mod of definicionModulos) {
    const activo = Boolean(modulos[mod.key] && modulos[mod.key].activo);
    const total = mod.ok + mod.fallo;
    if (activo && total > 0) {
      tieneModulosConDatos = true;
      etiquetas.push(`${mod.label} (${mod.ok}/${total})`);
      valores.push(Math.round((mod.ok / total) * 100));
      colores.push(mod.color);
    }
  }

  if (totalDias === 0 && !tieneModulosConDatos) return null;

  let configGrafico;

  if (tieneModulosConDatos) {
    const tituloExtra = porcentaje !== null ? `Consistencia: ${porcentaje}%` : 'Hábitos Activos';
    configGrafico = {
      type: 'horizontalBar',
      data: {
        labels: etiquetas,
        datasets: [{
          label: '% Cumplimiento',
          data: valores,
          backgroundColor: colores,
          borderRadius: 6
        }]
      },
      options: {
        legend: { display: false },
        title: {
          display: true,
          text: `KAIROS AI — ${tituloExtra}`,
          fontSize: 15,
          fontColor: '#1f2937'
        },
        scales: {
          xAxes: [{ ticks: { min: 0, max: 100, callback: (v) => v + '%' } }],
          yAxes: [{ ticks: { fontSize: 12, fontColor: '#111827' } }]
        },
        plugins: {
          datalabels: {
            display: true,
            anchor: 'end',
            align: 'right',
            color: '#111827',
            font: { weight: 'bold' },
            formatter: (val) => val + '%'
          }
        }
      }
    };
  } else {
    configGrafico = {
      type: 'doughnut',
      data: {
        labels: [
          `Al 100% (${cumplidos})`,
          `Parciales (${parciales})`,
          `Fallidos (${fallidos})`
        ],
        datasets: [{
          data: [cumplidos, parciales, fallidos],
          backgroundColor: ['#10b981', '#f59e0b', '#ef4444'],
          borderWidth: 2
        }]
      },
      options: {
        cutoutPercentage: 62,
        title: {
          display: true,
          text: `KAIROS AI — Consistencia Acumulada (${totalDias} días)`,
          fontSize: 15,
          fontColor: '#1f2937'
        },
        legend: {
          position: 'bottom',
          labels: { fontSize: 13, fontColor: '#111827' }
        },
        plugins: {
          doughnutlabel: {
            labels: [
              { text: `${porcentaje}%`, font: { size: 26, weight: 'bold' }, color: '#111827' },
              { text: 'Consistencia', font: { size: 13 }, color: '#6b7280' }
            ]
          }
        }
      }
    };
  }

  const jsonCodificado = encodeURIComponent(JSON.stringify(configGrafico));
  return `https://quickchart.io/chart?w=600&h=360&bkg=white&c=${jsonCodificado}`;
}

function generarGraficoSemanal(m = {}) {
  const sCump = m.semana_cumplidos || 0;
  const sParc = m.semana_parciales || 0;
  const sFall = m.semana_fallidos || 0;
  const totalSem = sCump + sParc + sFall;

  if (totalSem === 0) return null;

  const pctSem = Math.round(((sCump + (sParc * 0.5)) / totalSem) * 100);
  const config = {
    type: 'doughnut',
    data: {
      labels: [`Al 100% (${sCump})`, `Parciales (${sParc})`, `Fallidos (${sFall})`],
      datasets: [{
        data: [sCump, sParc, sFall],
        backgroundColor: ['#10b981', '#f59e0b', '#ef4444'],
        borderWidth: 2
      }]
    },
    options: {
      cutoutPercentage: 62,
      title: {
        display: true,
        text: `KAIROS AI — Resumen Semanal (${pctSem}%)`,
        fontSize: 15,
        fontColor: '#1f2937'
      },
      legend: {
        position: 'bottom',
        labels: { fontSize: 13, fontColor: '#111827' }
      },
      plugins: {
        doughnutlabel: {
          labels: [
            { text: `${pctSem}%`, font: { size: 26, weight: 'bold' }, color: '#111827' },
            { text: 'Esta semana', font: { size: 13 }, color: '#6b7280' }
          ]
        }
      }
    }
  };

  return `https://quickchart.io/chart?w=600&h=360&bkg=white&c=${encodeURIComponent(JSON.stringify(config))}`;
}

module.exports = { generarGraficoProgreso, generarGraficoSemanal };