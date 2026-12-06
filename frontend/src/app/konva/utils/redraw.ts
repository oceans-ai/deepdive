export default function redraw(node) {
  const drawingNode = node.getLayer() || node.getStage();

  if (drawingNode) { drawingNode.batchDraw(); }
}
