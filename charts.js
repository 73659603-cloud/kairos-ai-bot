function generarGraficoProgreso(userData) {
  const m = userData.metricas_rendimiento || {};
  const cumplidos = m.cumplidos || 0;
  const parciales = m.parciales || 0;
  const fallidos = m.fallidos || 0;
  const totalDias = cumplidos + parciales + fallidos;

  if (totalDias === 0) return null;

  const porcentaje = Math.round(((cumplidos + (parciales * 0.5)) / totalDias) * 100);
  let configGrafico;

  if (userData.es_heldyn) {
    // Gráfico de barras horizontales para Modo Heldyn (Consistencia + Hábitos)
    const defTotal = (m.dias_deficit_ok || 0) + (m.dias_deficit_fallo || 0);
    const pctDeficit = defTotal > 0 ? Math.round(((m.dias_deficit_ok || 0) / defTotal) * 100) : 0;

    const protTotal = (m.dias_proteina_ok || 0) + (m.dias_proteina_fallo || 0);
    const pctProteina = protTotal > 0 ? Math.round(((m.dias_proteina_ok || 0) / protTotal) * 100) : 0;

    const aguaTotal = (m.dias_agua_ok || 0) + (m.dias_agua_fallo || 0);
    const pctAgua = aguaTotal > 0 ? Math.round(((m.dias_agua_ok || 0) / aguaTotal) * 100) : 0;

    configGrafico = {
      type: 'horizontalBar',
      data: {
        labels: ['Consistencia', 'Déficit 1800', 'Proteína 130g', 'Agua 3L'],
        datasets: [{
          label: '% Cumplimiento',
          data: [porcentaje, pctDeficit, pctProteina, pctAgua],
          backgroundColor: ['#3b82f6', '#10b981', '#f59e0b', '#06b6d4'],
          borderRadius: 6
        }]
      },
      options: {
        legend: { display: false },
        title: {
          display: true,
          text: `KAIROS AI — Rendimiento (${porcentaje}% Consistencia | Racha: ${m.racha_actual || 0}d)`,
          fontSize: 15,
          fontColor: '#1f2937'
        },
        scales: {
          xAxes: [{ ticks: { min: 0, max: 100, callback: (v) => v + '%' } }],
          yAxes: [{ ticks: { fontSize: 13, fontColor: '#111827' } }]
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
    // Gráfico de dona limpio para usuarios generales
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
          text: `KAIROS AI — Consistencia: ${porcentaje}% (Racha: ${m.racha_actual || 0} días)`,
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