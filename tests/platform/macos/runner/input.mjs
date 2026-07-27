import { InfrastructureError } from "./cdp-session.mjs";

export async function resolvePointerTarget(
  session,
  selector,
  index = 0,
  text = "",
  pointerSelector = ""
) {
  const expression = `(() => {
    const selector = ${JSON.stringify(selector)};
    const index = ${JSON.stringify(Number(index || 0))};
    const pointerSelector = ${JSON.stringify(String(pointerSelector || ""))};
    const wantedText = ${JSON.stringify(String(text || ""))}
      .trim()
      .toLowerCase()
      .replace(/\\s+/g, " ");
    const visible = (node) => {
      if (!node || typeof node.getBoundingClientRect !== "function") return false;
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.width >= 2 && rect.height >= 2 &&
        style.display !== "none" && style.visibility !== "hidden" &&
        style.opacity !== "0" && style.pointerEvents !== "none";
    };
    const label = (node) => String(
      node && node.getAttribute && (
        node.getAttribute("aria-label") ||
        node.getAttribute("title")
      ) ||
      node && node.textContent ||
      ""
    ).trim().toLowerCase().replace(/\\s+/g, " ");
    const candidates = Array.from(document.querySelectorAll(selector))
      .filter(visible)
      .filter((node) => !wantedText || label(node).includes(wantedText))
      .sort((left, right) => wantedText
        ? label(left).length - label(right).length
        : 0);
    const target = candidates[index] || null;
    if (!target) {
      return { found: false, selector, index, visibleCount: candidates.length };
    }
    const pointerTarget = pointerSelector
      ? target.querySelector(pointerSelector)
      : target;
    if (!pointerTarget || !visible(pointerTarget)) {
      return {
        found: false,
        selector,
        pointerSelector,
        index,
        visibleCount: candidates.length,
        reason: "visible-pointer-subtarget-not-found"
      };
    }
    let pointerRect = pointerTarget.getBoundingClientRect();
    const outsideViewport =
      pointerRect.right <= 0 ||
      pointerRect.bottom <= 0 ||
      pointerRect.left >= innerWidth ||
      pointerRect.top >= innerHeight;
    if (outsideViewport &&
        typeof pointerTarget.scrollIntoView === "function") {
      pointerTarget.scrollIntoView({
        behavior: "instant",
        block: "center",
        inline: "nearest"
      });
      pointerRect = pointerTarget.getBoundingClientRect();
    }
    const rect = target.getBoundingClientRect();
    const visibleLeft = Math.max(0, pointerRect.left);
    const visibleRight = Math.min(innerWidth, pointerRect.right);
    const visibleTop = Math.max(0, pointerRect.top);
    const visibleBottom = Math.min(innerHeight, pointerRect.bottom);
    const hasVisibleIntersection =
      visibleRight - visibleLeft >= 2 &&
      visibleBottom - visibleTop >= 2;
    const x = Math.round(
      hasVisibleIntersection
        ? visibleLeft + (visibleRight - visibleLeft) / 2
        : pointerRect.left + pointerRect.width / 2
    );
    const y = Math.round(
      hasVisibleIntersection
        ? visibleTop + (visibleBottom - visibleTop) / 2
        : pointerRect.top + pointerRect.height / 2
    );
    const hit = document.elementFromPoint(x, y);
    const hitInsideTarget = Boolean(hit && (hit === target || target.contains(hit)));
    const hitInsidePointerTarget = Boolean(
      hit && (hit === pointerTarget || pointerTarget.contains(hit))
    );
    const describe = (node) => node && ({
      tagName: String(node.tagName || "").toLowerCase(),
      id: String(node.id || ""),
      role: String(node.getAttribute && node.getAttribute("role") || ""),
      ariaLabel: String(node.getAttribute && node.getAttribute("aria-label") || ""),
      testId: String(node.getAttribute && node.getAttribute("data-testid") || ""),
      classes: Array.from(node.classList || []).map(String)
    });
    return {
      found: true,
      selector,
      pointerSelector,
      text: wantedText,
      index,
      visibleCount: candidates.length,
      scrolledIntoView: outsideViewport,
      hasVisibleIntersection,
      center: { x, y },
      rect: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      },
      pointerRect: {
        left: Math.round(pointerRect.left),
        top: Math.round(pointerRect.top),
        width: Math.round(pointerRect.width),
        height: Math.round(pointerRect.height)
      },
      viewport: { width: innerWidth, height: innerHeight },
      target: describe(target),
      pointerTarget: describe(pointerTarget),
      hitTarget: describe(hit),
      hitInsideTarget,
      hitInsidePointerTarget
    };
  })()`;
  return session.evaluate(expression, { timeoutMs: 5_000 });
}

export async function dispatchCoordinateClick(session, point) {
  const x = Number(point && point.x);
  const y = Number(point && point.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new InfrastructureError("Real pointer input requires finite viewport coordinates");
  }
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x,
    y,
    button: "none",
    buttons: 0,
    pointerType: "mouse"
  });
  await session.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x,
    y,
    button: "left",
    buttons: 1,
    clickCount: 1,
    pointerType: "mouse"
  });
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x,
    y,
    button: "left",
    buttons: 0,
    clickCount: 1,
    pointerType: "mouse"
  });
  return { dispatched: true, input: "cdp-coordinate-pointer", x, y };
}

export async function dispatchCoordinateDoubleClick(session, point) {
  const x = Number(point && point.x);
  const y = Number(point && point.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new InfrastructureError(
      "Real pointer input requires finite viewport coordinates"
    );
  }
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x,
    y,
    button: "none",
    buttons: 0,
    pointerType: "mouse"
  });
  for (const clickCount of [1, 2]) {
    await session.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      buttons: 1,
      clickCount,
      pointerType: "mouse"
    });
    await session.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      buttons: 0,
      clickCount,
      pointerType: "mouse"
    });
  }
  return {
    dispatched: true,
    input: "cdp-coordinate-pointer-double-click",
    x,
    y
  };
}

export async function dispatchCoordinateHover(session, point) {
  const x = Number(point && point.x);
  const y = Number(point && point.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new InfrastructureError(
      "Real pointer input requires finite viewport coordinates"
    );
  }
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x,
    y,
    button: "none",
    buttons: 0,
    pointerType: "mouse"
  });
  return {
    dispatched: true,
    input: "cdp-coordinate-pointer-hover",
    x,
    y
  };
}

export async function dispatchNativeKeyPress(session, key) {
  const normalized = String(key || "");
  const definitions = {
    Tab: {
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 48
    }
  };
  const definition = definitions[normalized];
  if (!definition) {
    throw new InfrastructureError(
      `Unsupported real keyboard key: ${normalized || "(empty)"}`
    );
  }
  await session.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    ...definition
  });
  await session.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    ...definition
  });
  return {
    dispatched: true,
    input: "cdp-native-keyboard",
    key: definition.key,
    code: definition.code
  };
}

export async function dispatchCoordinateWheel(
  session,
  point,
  deltaY
) {
  const x = Number(point && point.x);
  const y = Number(point && point.y);
  const vertical = Number(deltaY);
  if (![x, y, vertical].every(Number.isFinite)) {
    throw new InfrastructureError(
      "Real pointer wheel input requires finite viewport coordinates and delta"
    );
  }
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x,
    y,
    button: "none",
    buttons: 0,
    pointerType: "mouse"
  });
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x,
    y,
    deltaX: 0,
    deltaY: vertical,
    button: "none",
    buttons: 0,
    pointerType: "mouse"
  });
  return {
    dispatched: true,
    input: "cdp-coordinate-pointer-wheel",
    x,
    y,
    deltaY: vertical
  };
}

export async function dispatchCoordinateDrag(
  session,
  start,
  end,
  steps = 8
) {
  const startX = Number(start && start.x);
  const startY = Number(start && start.y);
  const endX = Number(end && end.x);
  const endY = Number(end && end.y);
  if (![startX, startY, endX, endY].every(Number.isFinite)) {
    throw new InfrastructureError(
      "Real pointer drag requires finite viewport coordinates"
    );
  }
  const count = Math.max(1, Math.min(32, Number(steps || 8)));
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: startX,
    y: startY,
    button: "none",
    buttons: 0,
    pointerType: "mouse"
  });
  await session.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: startX,
    y: startY,
    button: "left",
    buttons: 1,
    clickCount: 1,
    pointerType: "mouse"
  });
  for (let index = 1; index <= count; index += 1) {
    const fraction = index / count;
    await session.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: startX + (endX - startX) * fraction,
      y: startY + (endY - startY) * fraction,
      button: "left",
      buttons: 1,
      pointerType: "mouse"
    });
  }
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: endX,
    y: endY,
    button: "left",
    buttons: 0,
    clickCount: 1,
    pointerType: "mouse"
  });
  return {
    dispatched: true,
    input: "cdp-coordinate-pointer-drag",
    start: { x: startX, y: startY },
    end: { x: endX, y: endY },
    steps: count
  };
}

export async function realScrollToTop(session, options = {}) {
  const selector = String(options.selector || "");
  const target = await resolvePointerTarget(
    session,
    selector,
    Number(options.index || 0),
    String(options.text || ""),
    String(options.pointerSelector || "")
  );
  if (!target || !target.found || !target.hasVisibleIntersection) {
    throw new InfrastructureError(
      "Visible pointer wheel target was not found",
      { target }
    );
  }
  const maximumWheels = Math.max(
    1,
    Math.min(20, Number(options.maximumWheels || 8))
  );
  const wheelDeltaY = -Math.abs(
    Number(options.wheelDeltaY || 1_200)
  );
  const intervalMs = Math.max(0, Number(options.intervalMs || 30));
  const readScroll = () => session.evaluate(`(() => {
    const nodes = Array.from(document.querySelectorAll(
      ${JSON.stringify(selector)}
    ));
    const scroll = nodes.find((node) =>
      Number(node.scrollHeight || 0) >
        Number(node.clientHeight || 0) + 2
    ) || nodes[0] || null;
    return {
      found: Boolean(scroll),
      scrollTop: Number(scroll && scroll.scrollTop || 0),
      scrollHeight: Number(scroll && scroll.scrollHeight || 0),
      clientHeight: Number(scroll && scroll.clientHeight || 0)
    };
  })()`, { timeoutMs: 5_000 });
  let state = await readScroll();
  const inputs = [];
  for (let index = 0;
    index < maximumWheels && state.scrollTop > 1;
    index += 1) {
    inputs.push(await dispatchCoordinateWheel(
      session,
      target.center,
      wheelDeltaY
    ));
    if (intervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    state = await readScroll();
  }
  return {
    success: state.found === true && state.scrollTop <= 1,
    action: "realScrollToTop",
    target,
    input: "cdp-coordinate-pointer-wheel",
    wheelCount: inputs.length,
    wheelDeltaY,
    state
  };
}

export async function realClick(session, options) {
  const target = await resolvePointerTarget(
    session,
    String(options && options.selector || ""),
    Number(options && options.index || 0),
    String(options && options.text || ""),
    String(options && options.pointerSelector || "")
  );
  if (!target || !target.found) {
    throw new InfrastructureError("Visible pointer target was not found", { target });
  }
  if (options && options.strictTarget !== false && (
    !target.hitInsideTarget ||
    options.pointerSelector && !target.hitInsidePointerTarget
  )) {
    throw new InfrastructureError("Pointer target center is covered by another element", { target });
  }
  const input = await dispatchCoordinateClick(session, target.center);
  return {
    success: true,
    action: "realClick",
    target,
    input
  };
}

export async function readCurrentRoute(session) {
  return session.evaluate(`(() => String(
    window.Spicetify &&
    window.Spicetify.Platform &&
    window.Spicetify.Platform.History &&
    window.Spicetify.Platform.History.location &&
    (
      window.Spicetify.Platform.History.location.pathname ||
      window.Spicetify.Platform.History.location.href
    ) ||
    location.pathname ||
    location.href ||
    ""
  ))()`, { timeoutMs: 5_000 });
}

export async function realClickUntilRoute(session, options) {
  const expectedRoute = String(options && options.expectedRoute || "");
  if (!expectedRoute) {
    throw new InfrastructureError(
      "Real pointer navigation requires an exact expected route"
    );
  }
  const timeoutMs = Math.max(1, Number(options && options.timeoutMs || 8_000));
  const settleTimeoutMs = Math.max(
    0,
    Number((options && options.settleTimeoutMs) ?? 1_200)
  );
  const intervalMs = Math.max(
    0,
    Number((options && options.intervalMs) ?? 100)
  );
  const maxAttempts = Math.max(
    1,
    Number(options && options.maxAttempts || 4)
  );
  const deadline = Date.now() + timeoutMs;
  let route = await readCurrentRoute(session);
  if (route === expectedRoute) {
    return {
      success: true,
      action: "realClickUntilRoute",
      expectedRoute,
      route,
      attempts: 0,
      inputs: []
    };
  }

  const inputs = [];
  let targetReadinessError = null;
  while (inputs.length < maxAttempts && Date.now() <= deadline) {
    let click;
    try {
      click = await realClick(session, options);
      targetReadinessError = null;
    }
    catch (error) {
      const recoverable = error instanceof InfrastructureError &&
        /pointer target (?:was not found|center is covered)/i.test(
          String(error.message || "")
        );
      if (!recoverable) throw error;
      targetReadinessError = {
        name: error.name,
        message: error.message,
        details: error.details
      };
      if (Date.now() < deadline && intervalMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
      continue;
    }
    inputs.push(click);
    const attempt = inputs.length;
    const settleDeadline = Math.min(
      deadline,
      Date.now() + settleTimeoutMs
    );
    do {
      route = await readCurrentRoute(session);
      if (route === expectedRoute) {
        return {
          success: true,
          action: "realClickUntilRoute",
          expectedRoute,
          route,
          attempts: attempt,
          target: click.target,
          input: click.input,
          inputs
        };
      }
      if (Date.now() < settleDeadline && intervalMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
    } while (Date.now() < settleDeadline);
  }

  return {
    success: false,
    action: "realClickUntilRoute",
    reason: "expected-route-did-not-mount-after-real-pointer-input",
    expectedRoute,
    route,
    attempts: inputs.length,
    targetReadinessError,
    target: inputs.at(-1) && inputs.at(-1).target,
    input: inputs.at(-1) && inputs.at(-1).input,
    inputs
  };
}

export async function realDoubleClick(session, options) {
  const target = await resolvePointerTarget(
    session,
    String(options && options.selector || ""),
    Number(options && options.index || 0),
    String(options && options.text || ""),
    String(options && options.pointerSelector || "")
  );
  if (!target || !target.found) {
    throw new InfrastructureError(
      "Visible pointer target was not found",
      { target }
    );
  }
  if (options && options.strictTarget !== false && (
    !target.hitInsideTarget ||
    options.pointerSelector && !target.hitInsidePointerTarget
  )) {
    throw new InfrastructureError(
      "Pointer target center is covered by another element",
      { target }
    );
  }
  const input = await dispatchCoordinateDoubleClick(
    session,
    target.center
  );
  return {
    success: true,
    action: "realDoubleClick",
    target,
    input
  };
}

export async function realHover(session, options) {
  const target = await resolvePointerTarget(
    session,
    String(options && options.selector || ""),
    Number(options && options.index || 0),
    String(options && options.text || ""),
    String(options && options.pointerSelector || "")
  );
  if (!target || !target.found) {
    throw new InfrastructureError(
      "Visible pointer target was not found",
      { target }
    );
  }
  if (options && options.strictTarget !== false && (
    !target.hitInsideTarget ||
    options.pointerSelector && !target.hitInsidePointerTarget
  )) {
    throw new InfrastructureError(
      "Pointer target center is covered by another element",
      { target }
    );
  }
  const input = await dispatchCoordinateHover(session, target.center);
  return {
    success: true,
    action: "realHover",
    target,
    input
  };
}

export async function realDrag(session, options) {
  const target = await resolvePointerTarget(
    session,
    String(options && options.selector || ""),
    Number(options && options.index || 0),
    String(options && options.text || ""),
    String(options && options.pointerSelector || "")
  );
  if (!target || !target.found) {
    throw new InfrastructureError(
      "Visible pointer drag target was not found",
      { target }
    );
  }
  if (options && options.strictTarget !== false && (
    !target.hitInsideTarget ||
    options.pointerSelector && !target.hitInsidePointerTarget
  )) {
    throw new InfrastructureError(
      "Pointer drag target center is covered by another element",
      { target }
    );
  }
  const rect = target.pointerRect || target.rect;
  const requestedFraction = (value, fallback) =>
    Number.isFinite(Number(value)) ? Number(value) : fallback;
  const insetFraction = (value) => Math.max(
    0.02,
    Math.min(0.98, value)
  );
  const edgeFraction = (value) => Math.max(0, Math.min(1, value));
  const allowHorizontalEdge = Boolean(
    options && options.allowHorizontalEdge === true
  );
  const requestedStart = requestedFraction(
    options && options.startFraction,
    0.25
  );
  const requestedEnd = requestedFraction(
    options && options.endFraction,
    0.75
  );
  const appliedStart = (
    allowHorizontalEdge ? edgeFraction : insetFraction
  )(requestedStart);
  const appliedEnd = (
    allowHorizontalEdge ? edgeFraction : insetFraction
  )(requestedEnd);
  const yFraction = insetFraction(requestedFraction(
    options && options.yFraction,
    0.5
  ));
  const point = (fraction) => ({
    x: rect.left + rect.width * fraction,
    y: rect.top + rect.height * yFraction
  });
  const start = point(appliedStart);
  const end = point(appliedEnd);
  const input = await dispatchCoordinateDrag(
    session,
    start,
    end,
    Number(options && options.steps || 8)
  );
  return {
    success: true,
    action: "realDrag",
    target,
    input,
    fractions: {
      requestedStart,
      appliedStart,
      requestedEnd,
      appliedEnd,
      y: yFraction,
      allowHorizontalEdge
    }
  };
}
