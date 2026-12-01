// Превью каталога: по строке на упражнение «id секунд_петли доля_конца» для съёмки scene-shoot (адаптер film).
// Доля конца (N-1)/N: последний кадр не повторяет первый, петля сходится без рывка. Аргументы: кадров в секунду, id (по умолчанию все).
import { EXERCISES, cycleOf } from '../src/trainer/exercises.js';
import { thumbLoop } from '../src/trainer/show.js';
const [fps = '12', ...ids] = process.argv.slice(2);
for (const e of EXERCISES.filter((e) => !ids.length || ids.includes(e.id))) {
  const { sec } = thumbLoop(cycleOf(e) * (e.span ?? 1)), n = Math.round(sec * +fps);
  console.log(e.id, sec, ((n - 1) / n).toFixed(6));
}
