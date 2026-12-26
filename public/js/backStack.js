const stack = [];
let ignorePopstates = 0;

window.addEventListener('popstate', () => {
  if (ignorePopstates > 0) {
    ignorePopstates -= 1;
    return;
  }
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

export function clearBackLayers(keepId = null) {
  if (!stack.length) return;
  let startIdx = 0;
  if (keepId !== null) {
    const keepIdx = stack.findIndex((item) => item.id === keepId);
    if (keepIdx !== -1) startIdx = keepIdx + 1;
  }

  const removed = stack.splice(startIdx);
  if (!removed.length) return;

  const pendingSteps = removed.filter((item) => !item.closing).length;

  for (let i = removed.length - 1; i >= 0; i -= 1) {
    try {
      removed[i].onClose?.();
    } catch (err) {
      console.error('[backStack] clearBackLayers onClose failed:', err);
    }
  }

  if (pendingSteps > 0) {
    ignorePopstates += 1;
    history.go(-pendingSteps);
  }
}
