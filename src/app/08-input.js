// ---------- input ----------
let drawing = false, start = null, raw = [], moving = false, moved = [0, 0];
function pos(e){
  const r = cv.getBoundingClientRect();
  return [ (e.clientX - r.left) * S.w / r.width, (e.clientY - r.top) * S.h / r.height ];
}
