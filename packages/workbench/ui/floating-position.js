// Coordinates are local to the overlay, not the scrolled transcript. Constrain
// the panel to the visible viewport as well (pinch zoom or a soft keyboard).
export function visibleArea(rect,viewport) {
  const left=Math.max(rect.left,viewport?.offsetLeft??rect.left)
  const top=Math.max(rect.top,viewport?.offsetTop??rect.top)
  const right=viewport?Math.min(rect.right,viewport.offsetLeft+viewport.width):rect.right
  const bottom=viewport?Math.min(rect.bottom,viewport.offsetTop+viewport.height):rect.bottom
  const gap=Math.max(0,Math.min(10,Math.floor(Math.min(right-left,bottom-top)/20)))
  return {left:left-rect.left+gap,top:top-rect.top+gap,
    width:Math.max(0,right-left-2*gap),height:Math.max(0,bottom-top-2*gap)}
}

export function fitPanel(position,box,width,height) {
  const xMax=box.left+Math.max(0,box.width-width)
  const yMax=box.top+Math.max(0,box.height-height)
  return {
    x:Math.min(xMax,Math.max(box.left,position?.x??xMax-14)),
    y:Math.min(yMax,Math.max(box.top,position?.y??(box.top+yMax)/2)),
  }
}
