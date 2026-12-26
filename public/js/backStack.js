const stack = [];

window.addEventListener('popstate', () => {
  const top = stack.pop();
  if (!top) return;
  try {
    top.onClose?.();
  } catch (err) {
    console.error('[backStack] onClose failed:', err);
  }
});

export function pushBackLayer(id, onClose) {
  if (!id || stack.some((item) => item.id === id)) return;
  stack.push({ id, onClose, closing: false });
  history.pushState({ uiLayer: id }, '');
}

export function popBackLayer(id) {
  const top = stack[stack.length - 1];
  if (!top) return false;
  if (id !== undefined && top.id !== id) return false;
  if (top.closing) return false;

  top.closing = true;
  history.back();
  return true;
}

export function clearBackLayers() {
  if (!stack.length) return;
  const removed = stack.splice(0);
  const pendingSteps = removed.filter((item) => !item.closing).length;

  for (let i = removed.length - 1; i >= 0; i -= 1) {
    try {
      removed[i].onClose?.();
    } catch (err) {
      console.error('[backStack] clearBackLayers onClose failed:', err);
    }
  }

  if (pendingSteps > 0) {
    history.go(-pendingSteps);
  }
}
