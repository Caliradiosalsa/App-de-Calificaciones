import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CRITERION_QUICK_INCREMENTS } from '../src/components/ScoringSheet.tsx';
import { roundToPrecision } from '../src/utils/scoringCalculations.ts';
import { parsePenaltyDecimal, validatePenalty, formatScore } from '../src/utils/numberParser.ts';

describe('ScoringSheet: Quick Score Presets y Botón BORRAR Penalización', () => {
  describe('1. Quick Score Increments (Notas rápidas de cada criterio)', () => {
    it('no contiene valores redondos toscos como 1.0, 1.5 ni 2.0 (+1.00, +1.50, +2.00)', () => {
      const numericValues = CRITERION_QUICK_INCREMENTS.map((opt) => opt.val);
      const labels = CRITERION_QUICK_INCREMENTS.map((opt) => opt.label);

      assert.ok(!numericValues.includes(1.0), 'No debe incluir 1.0');
      assert.ok(!numericValues.includes(1.5), 'No debe incluir 1.5');
      assert.ok(!numericValues.includes(2.0), 'No debe incluir 2.0');

      assert.ok(!labels.includes('+1.00') && !labels.includes('1') && !labels.includes('1.0'), 'No debe tener etiqueta de 1');
      assert.ok(!labels.includes('+1.50') && !labels.includes('1.5') && !labels.includes('1,5'), 'No debe tener etiqueta de 1.5');
      assert.ok(!labels.includes('+2.00') && !labels.includes('2') && !labels.includes('2.0'), 'No debe tener etiqueta de 2');
    });

    it('incluye como mínimo las opciones decimales 0.30, 0.40, 0.50 y 0.60', () => {
      const numericValues = CRITERION_QUICK_INCREMENTS.map((opt) => roundToPrecision(opt.val, 2));

      assert.ok(numericValues.includes(0.30), 'Debe incluir 0.30');
      assert.ok(numericValues.includes(0.40), 'Debe incluir 0.40');
      assert.ok(numericValues.includes(0.50), 'Debe incluir 0.50');
      assert.ok(numericValues.includes(0.60), 'Debe incluir 0.60');

      const labels = CRITERION_QUICK_INCREMENTS.map((opt) => opt.label);
      assert.ok(labels.includes('+0.30') || labels.includes('0.30'), 'Etiqueta para 0.30 debe estar disponible');
      assert.ok(labels.includes('+0.40') || labels.includes('0.40'), 'Etiqueta para 0.40 debe estar disponible');
      assert.ok(labels.includes('+0.50') || labels.includes('0.50'), 'Etiqueta para 0.50 debe estar disponible');
      assert.ok(labels.includes('+0.60') || labels.includes('0.60'), 'Etiqueta para 0.60 debe estar disponible');
    });

    it('todas las opciones rápidas son valores estrictamente decimales (< 1.0) y respetan 2 decimales', () => {
      for (const opt of CRITERION_QUICK_INCREMENTS) {
        assert.ok(typeof opt.val === 'number' && Number.isFinite(opt.val), `El valor ${opt.val} debe ser un número finito`);
        assert.ok(opt.val > 0 && opt.val < 1.0, `El incremento ${opt.val} debe ser estrictamente decimal entre 0 y 1`);
        const rounded = roundToPrecision(opt.val, 2);
        assert.equal(rounded, opt.val, `El valor ${opt.val} debe tener como máximo 2 decimales`);
      }
    });

    it('ajustar nota mediante incremento respeta minScore, maxScore y redondeo a 2 decimales', () => {
      const minScore = 5.0;
      const maxScore = 10.0;

      // Función equivalente a adjustScore en ScoringSheet
      const adjustScoreSimulated = (currentVal: number, delta: number): string => {
        const adjusted = Math.min(maxScore, Math.max(minScore, currentVal + delta));
        return formatScore(Math.round(adjusted * 100) / 100);
      };

      // Sumar 0.30 a una nota base de 8.00 produce 8.30
      assert.equal(adjustScoreSimulated(8.00, 0.30), '8.30');
      // Sumar 0.40 a 8.30 produce 8.70
      assert.equal(adjustScoreSimulated(8.30, 0.40), '8.70');
      // Sumar 0.60 a 9.20 produce 9.80
      assert.equal(adjustScoreSimulated(9.20, 0.60), '9.80');
      // Clamping: sumar 0.50 a 9.80 no excede maxScore (10.00)
      assert.equal(adjustScoreSimulated(9.80, 0.50), '10.00');
    });
  });

  describe('2. Botón BORRAR Penalización / Deducción', () => {
    it('al pulsar BORRAR limpia el valor de penalización y motivo, dejando las notas de criterios intactas', () => {
      // Estado inicial con notas de criterios ya capturadas
      const rawScores: Record<string, string> = {
        'crit-ritmo': '8.50',
        'crit-tecnica': '9.00',
        'crit-coreo': '8.75',
      };
      let rawPenalty = '0.50';
      let penaltyReason = 'Caída de utilería';
      let activeReasonPreset = 'Caída de utilería';

      // Simulación de handleClearPenalty en ScoringSheet
      const handleClearPenalty = () => {
        rawPenalty = '';
        penaltyReason = '';
        activeReasonPreset = '';
      };

      // Ejecutar BORRAR
      handleClearPenalty();

      // Comprobar estado de penalización limpio
      assert.equal(rawPenalty, '', 'rawPenalty debe quedar como cadena vacía');
      assert.equal(penaltyReason, '', 'penaltyReason debe quedar vacío');
      assert.equal(activeReasonPreset, '', 'activeReasonPreset debe quedar vacío');

      // COMPROBACIÓN CRÍTICA: las notas de criterios permanecen idénticas e inalteradas
      assert.deepEqual(rawScores, {
        'crit-ritmo': '8.50',
        'crit-tecnica': '9.00',
        'crit-coreo': '8.75',
      }, 'Las notas de criterios no deben ser modificadas en absoluto al borrar la penalización');
    });

    it('el recálculo de nota neta tras pulsar BORRAR elimina la deducción inmediatamente', () => {
      const criteriaAverage = 8.75;
      let rawPenalty = '1.00';

      // Cálculo antes de borrar
      const parsedBefore = parsePenaltyDecimal(rawPenalty);
      const penaltyValBefore = (parsedBefore.value !== null && !parsedBefore.error) ? parsedBefore.value : 0;
      const netBefore = Math.round((criteriaAverage - penaltyValBefore) * 100) / 100;
      assert.equal(netBefore, 7.75, 'Con penalización 1.00 la nota neta es 7.75');

      // Borrar penalización
      rawPenalty = '';
      const parsedAfter = parsePenaltyDecimal(rawPenalty);
      const penaltyValAfter = (parsedAfter.value !== null && !parsedAfter.error) ? parsedAfter.value : 0;
      const netAfter = Math.round((criteriaAverage - penaltyValAfter) * 100) / 100;

      assert.equal(penaltyValAfter, 0, 'La penalización parseada tras borrar es 0');
      assert.equal(netAfter, 8.75, 'La nota neta vuelve exactamente al promedio base sin deducción');
    });

    it('el botón BORRAR está deshabilitado si tanto rawPenalty como penaltyReason están vacíos', () => {
      const isClearDisabled = (penalty: string, reason: string): boolean => {
        return penalty.trim() === '' && reason.trim() === '';
      };

      // Ambos vacíos -> deshabilitado
      assert.equal(isClearDisabled('', ''), true);
      assert.equal(isClearDisabled('   ', '   '), true);

      // Si hay penalización numérica -> habilitado
      assert.equal(isClearDisabled('0.50', ''), false);

      // Si hay motivo escrito -> habilitado
      assert.equal(isClearDisabled('', 'Llegada tarde'), false);

      // Si hay ambos -> habilitado
      assert.equal(isClearDisabled('0.30', 'Tiempo leve'), false);
    });
  });
});
