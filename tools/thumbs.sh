#!/bin/bash
# Превью каталога упражнений Lev Pro Max: петля каждого упражнения (?thumb=1) снимается scene-shoot (адаптер film),
# собирается в анимированный WebP и неподвижный первый кадр JPG в ../lev-pro-max-app/public/trainer-thumbs/.
# Нужен dev-сервер тренера: npx vite --port 3963 --strictPort. Запуск: tools/thumbs.sh [id ...] (без id — все 92).
# Числа выбраны пробой 01.12.2026: 300 px, 12 к/с, WebP q65 (с 320 px и q70 папка вышла 16 МБ при пределе 15) (mp4 вчетверо легче, но упирается в автозапуск и предел видео на iOS).
# Каждый кадр ключевой (-kmin 1 -kmax 1): с разностными кадрами на тёмном фоне у бегущей фигуры копился сор «квадратами»
# (приёмка, carioca), а вес почти тот же (91 КБ против 84 у carioca). Кадры без альфы: так легче.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT=${PORT:-3963} FPS=12 SIZE=300 Q=65
S=~/.claude/skills/scene-shoot/shoot.mjs F=/opt/homebrew/bin/ffmpeg W=/opt/homebrew/bin/img2webp
OUT=${OUT:-$PWD/test-out/thumbs} DST=../lev-pro-max-app/public/trainer-thumbs
mkdir -p "$DST"
node tools/thumb-plan.mjs $FPS "$@" | while read -r id sec to; do
  # кадр 200 css px × 2 = 400 px, ужимаем до 320: края сглаживаются
  node $S video --adapter film --url "http://localhost:$PORT/trainer.html?thumb=1&ex=$id" --profile 200x200 \
    --from 0 --to "$to" --sec "$sec" --fps $FPS --lossless --out "$OUT" --name "$id" > /dev/null
  t=$(mktemp -d)
  $F -loglevel error -y -i "$OUT/raw/$id/%04d.png" -vf "scale=$SIZE:$SIZE:flags=lanczos,format=rgb24" "$t/%04d.png"
  $W -kmin 1 -kmax 1 -loop 0 -lossy -q $Q -m 6 -d $((1000 / FPS)) "$t"/*.png -o "$DST/$id.webp" > /dev/null 2>&1
  $F -loglevel error -y -i "$t/0001.png" -q:v 5 "$DST/$id.jpg"
  rm -rf "$t" "$OUT/raw/$id"
  echo "$id $(( $(stat -f%z "$DST/$id.webp") / 1024 )) КБ"
done
