#!/bin/bash
# Проверка превью каталога: на каждую запись каталога приложения есть непустые <id>.webp и <id>.jpg,
# в WebP больше одного кадра, первый кадр не чёрный (самая яркая точка Y от 120 из 255: фон тренера около 24, пол до 60, тело светлее).
cd "$(dirname "$0")/../../lev-pro-max-app/public/trainer-thumbs"
ids=$(node -e "console.log(require('../../src/lib/workout-catalog.json').map(e=>e.id).join(' '))")
bad=0 n=0
for id in $ids; do
  n=$((n+1))
  for f in $id.webp $id.jpg; do [ -s "$f" ] || { echo "нет или пустой: $f"; bad=1; }; done
  frames=$(/opt/homebrew/bin/webpinfo -summary "$id.webp" 2>/dev/null | grep -c "^Chunk ANMF") || true
  [ "${frames:-0}" -gt 1 ] || { echo "не петля: $id.webp ($frames кадров)"; bad=1; }
  y=$(/opt/homebrew/bin/ffmpeg -hide_banner -i "$id.jpg" -vf signalstats,metadata=print:key=lavfi.signalstats.YMAX -f null - 2>&1 | grep -o 'YMAX=[0-9.]*' | cut -d= -f2)
  awk -v y="$y" 'BEGIN{exit !(y>=120)}' || { echo "тёмный кадр: $id.jpg (Y $y)"; bad=1; }
done
extra=$(ls *.webp | wc -l | tr -d ' ')
echo "каталог $n, webp $extra, jpg $(ls *.jpg | wc -l | tr -d ' '), всего $(du -sk . | cut -f1) КБ"
[ "$extra" -eq "$n" ] || bad=1
exit $bad
