import {test} from 'node:test';
import assert from 'node:assert/strict';
import { createRenderLoop } from '../src/trainer/render-loop.js';
test('no scheduled work at rest, redraw on demand, capped animation, no background loop', () => {
  let queue=new Map(), id=0, frames=0, moving=false, visible=true;
  const loop=createRenderLoop({frame:()=>frames++, active:()=>moving,visible:()=>visible,fps:30,
    request:fn=>{queue.set(++id,fn);return id},cancel:key=>queue.delete(key)});
  function at(t){const callbacks=[...queue.values()];queue.clear();callbacks.forEach(fn=>fn(t));}
  loop.invalidate();at(0);assert.equal(frames,1);assert.equal(queue.size,0);
  moving=true;loop.invalidate();for(let i=1;i<=60;i++) at(i*1000/60);
  assert.ok(frames>=30 && frames<=32, `frames: ${frames}`);
  visible=false;loop.visibility();assert.equal(queue.size,0);
  const n=frames;loop.invalidate();at(3000);assert.equal(frames,n);
  moving=false;visible=true;loop.visibility();at(4000);assert.equal(frames,n+1);assert.equal(queue.size,0);
});
