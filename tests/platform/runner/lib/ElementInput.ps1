function Get-SelectorCandidates {
    param($Step, [Parameter(Mandatory = $true)] $SelectorMap)

    if ($Step.PSObject.Properties.Name -contains 'selector' -and $Step.selector) {
        return @([string]$Step.selector)
    }

    if ($Step.PSObject.Properties.Name -contains 'selectors' -and $Step.selectors) {
        if ($Step.selectors -is [array]) {
            return @($Step.selectors | ForEach-Object { [string]$_ })
        }
        return @([string]$Step.selectors)
    }

    if ($Step.PSObject.Properties.Name -contains 'selectorKey' -and $Step.selectorKey) {
        $key = [string]$Step.selectorKey
        if (-not $SelectorMap.PSObject.Properties.Name -contains $key) {
            throw "Flow step requires selectorKey mapped in spotify-selectors.json: $key"
        }
        return @($SelectorMap.$key)
    }

    return @()
}

function Resolve-FlowExpression {
    param(
        [Parameter(Mandatory = $true)] [string]$Expression,
        [Parameter(Mandatory = $true)] [hashtable]$Values
    )

    $rendered = $Expression
    foreach ($key in $Values.Keys) {
        $placeholder = "{{" + $key + "}}"
        if ($rendered.Contains($placeholder)) {
            $replacement = if ($Values[$key] -ne $null) {
                $Values[$key] | ConvertTo-Json -Depth 20 -Compress
            }
            else {
                'null'
            }
            $rendered = $rendered.Replace($placeholder, $replacement)
        }
    }
    return $rendered
}

function Invoke-ElementAction {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string[]]$Selectors,
        [Parameter(Mandatory = $true)] [string]$Action,
        [string]$PlaylistName,
        [string]$Text,
        [int]$Index = -1
    )

    $selectorsJson = ConvertTo-Json -InputObject ([object[]]@($Selectors)) -Depth 20 -Compress
    $playlistNameJson = if ($PlaylistName) { $PlaylistName | ConvertTo-Json -Depth 20 -Compress } else { 'null' }
    $textJson = if ($Text) { $Text | ConvertTo-Json -Depth 20 -Compress } else { 'null' }
    $indexJson = [string]$Index
    $escapedAction = $Action.Replace("'", "\\'")

    $expression = @"
(() => {
  const selectors = $selectorsJson;
  const playlistName = $playlistNameJson;
  const textNeedle = $textJson;
  const requestedIndex = Number('$indexJson') >= 0 ? Number('$indexJson') : -1;
  const action = '$escapedAction';

  const playlistNeedles = [];
  if (playlistName) {
    playlistNeedles.push(String(playlistName).trim().toLowerCase());
  }

  const fallbackSelectors = [
    '[role=\"listitem\"]',
    '[role=\"row\"]',
    '[role=\"button\"]',
    '[role=\"link\"]',
    'a',
    'button',
    '[data-testid]',
    '[data-spotx-lab-seeded-playlist]',
    '[data-spotx-lab-seeded-row]',
    '[data-spotx-lab-seeded-playlist-host]'
  ];

  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    if (style && (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0')) return false;
    return true;
  };

  const norm = (value) => String(value || '').toLowerCase().replace(/\\s+/g, ' ').trim();
  const exactDescendantText = (node, needle) => {
    if (!node || !node.querySelectorAll || !needle) return false;
    return Array.from(node.querySelectorAll('*')).some((child) => norm(child.textContent) === needle);
  };
  const containsWholeWords = (value, needle) => {
    const words = norm(value).split(/[^a-z0-9]+/).filter(Boolean);
    const wantedWords = norm(needle).split(/[^a-z0-9]+/).filter(Boolean);
    if (!wantedWords.length || words.length < wantedWords.length) return false;
    return words.some((_, index) => wantedWords.every((word, offset) => words[index + offset] === word));
  };

  const scoreNode = (node) => {
    if (!playlistNeedles.length) return 0;
    const aria = norm(node.getAttribute ? node.getAttribute('aria-label') : '');
    const title = norm(node.getAttribute ? node.getAttribute('title') : '');
    const text = norm((node.textContent || '') || '');
    const testid = norm(node.getAttribute ? node.getAttribute('data-testid') : '');
    const href = norm(node.getAttribute ? node.getAttribute('href') : '');
    let best = 0;
    for (const needle of playlistNeedles) {
      const withPlay = ('play ' + needle);
      if (aria === withPlay || title === withPlay || text === withPlay) return 12;
      if (aria === needle || title === needle || text === needle || testid === needle || href === needle) return 11;
      if (exactDescendantText(node, needle)) return 10;
      if (containsWholeWords(aria, withPlay) || containsWholeWords(title, withPlay) || containsWholeWords(text, withPlay)) {
        best = Math.max(best, 9);
      }
      if (containsWholeWords(aria, needle) || containsWholeWords(title, needle) || containsWholeWords(text, needle) ||
          containsWholeWords(testid, needle) || containsWholeWords(href, needle)) {
        best = Math.max(best, 8);
      }
    }
    return best;
  };

  let candidates = [];
  const seen = new Set();
  for (const selector of selectors) {
    let nodes = [];
    try {
      nodes = Array.from(document.querySelectorAll(selector));
    }
    catch (error) {
      continue;
    }

    for (const node of nodes) {
      if (!node || !node.isConnected || seen.has(node) || !visible(node)) continue;
      seen.add(node);
      candidates.push({
        selector,
        tag: node.tagName,
        testid: node.getAttribute ? node.getAttribute('data-testid') : null,
        aria: node.getAttribute ? node.getAttribute('aria-label') : null,
        title: node.getAttribute ? node.getAttribute('title') : null,
        text: (node.textContent || '').trim().slice(0, 220),
        score: scoreNode(node),
        node
      });
    }
  }

  const addFallbackCandidates = (scopedSelectors) => {
    const fallbackNeedles = [];
    if (playlistName) {
      fallbackNeedles.push(norm(playlistName));
    }
    if (textNeedle) {
      fallbackNeedles.push(norm(textNeedle));
    }

    for (const selector of scopedSelectors) {
      let nodes = [];
      try {
        nodes = Array.from(document.querySelectorAll(selector));
      }
      catch (error) {
        continue;
      }

      for (const node of nodes) {
        if (!node || !node.isConnected || seen.has(node) || !visible(node)) {
          continue;
        }
        const aria = norm(node.getAttribute ? node.getAttribute('aria-label') : '');
        const title = norm(node.getAttribute ? node.getAttribute('title') : '');
        const text = norm((node.textContent || '').trim());
        const testid = norm(node.getAttribute ? node.getAttribute('data-testid') : '');
        const href = norm(node.getAttribute ? node.getAttribute('href') : '');
    const combined = (aria + ' ' + title + ' ' + text + ' ' + testid + ' ' + href);
        let score = 0;

        if (!fallbackNeedles.length) {
          score = 1;
        }
        else {
          for (const needle of fallbackNeedles) {
            if (!needle) {
              continue;
            }
            if (combined === ('play ' + needle)) {
              score = Math.max(score, 4);
            }
            if (combined === needle) {
              score = Math.max(score, 3);
            }
            if (containsWholeWords(combined, ('play ' + needle))) {
              score = Math.max(score, 3);
            }
            if (exactDescendantText(node, needle)) {
              score = Math.max(score, 3);
            }
            if (containsWholeWords(combined, needle)) {
              score = Math.max(score, 2);
            }
          }
        }

        if (selector === 'a' || selector === 'button' || selector === '[role=\"button\"]') {
          if (playlistNeedles.length === 0) {
            score += 1;
          }
        }

        seen.add(node);
        candidates.push({
          selector: selector,
          tag: node.tagName,
          testid: testid ? node.getAttribute('data-testid') : null,
          aria: node.getAttribute ? node.getAttribute('aria-label') : null,
          title: node.getAttribute ? node.getAttribute('title') : null,
          text: (node.textContent || '').trim().slice(0, 220),
          node: node,
          score: Math.max(score, scoreNode(node))
        });
      }
    }
  };

  if ((!candidates || !candidates.length) || requestedIndex >= 0 || playlistName || textNeedle) {
    const wanted = norm(playlistName || textNeedle);
    const wantPlay = wanted.indexOf('play') === 0 ? wanted : ('play ' + wanted);
    const shouldAddPlaylistFallback = candidates.length === 0 || playlistName || textNeedle || requestedIndex >= 0;
    if (shouldAddPlaylistFallback) {
      const fallbackWanted = wanted;
      const fallbackOrder = [
        '[aria-label*="' + fallbackWanted + '"]',
        '[title*="' + fallbackWanted + '"]',
        '[data-testid]',
        'a[href]',
        '[data-spotx-lab-seeded-playlist]',
        '[data-spotx-lab-seeded-row]'
      ];

      addFallbackCandidates(fallbackOrder);
      addFallbackCandidates(fallbackSelectors);
      if (fallbackWanted) {
        for (const s of fallbackSelectors.slice()) {
          if (s === '[role=\"button\"]' || s === '[role=\"link\"]') {
            continue;
          }
          addFallbackCandidates([s]);
        }
      }
      if (candidates.length > 0 && wanted) {
        const byText = candidates.filter((item) =>
          containsWholeWords(item.text, wanted) ||
          containsWholeWords(item.aria, wanted) ||
          containsWholeWords(item.title, wanted) ||
          containsWholeWords(item.testid, wanted) ||
          exactDescendantText(item.node, wanted)
        );
        if (byText.length) {
          candidates = byText;
        }
        const byWordBoundary = candidates.filter((item) => {
          const t = (' ' + String(item.text).toLowerCase() + ' ');
          return t.indexOf((' ' + wanted + ' ')) >= 0;
        });
        if (byWordBoundary.length) {
          candidates = byWordBoundary;
        }
      }
    }
  }

  if (!candidates || !candidates.length) {
    return JSON.stringify({ success: false, reason: 'No matching elements found', tried: selectors, fallbackAttempted: true });
  }

  let filtered = candidates.slice();

  if (textNeedle) {
    const wanted = norm(textNeedle);
    const byText = filtered.filter((item) => {
      return norm(item.text).indexOf(wanted) >= 0 || norm(item.aria).indexOf(wanted) >= 0 || norm(item.title).indexOf(wanted) >= 0;
    });
    if (byText.length) {
      filtered = byText;
    }
  }

  if (playlistNeedles.length) {
    const byScore = filtered.filter((entry) => Number(entry.score) > 0).sort((a, b) => b.score - a.score);
    if (byScore.length) {
      filtered = byScore;
    }
    else {
      return JSON.stringify({ success: false, reason: 'No elements matched requested playlist criteria', wanted: playlistNeedles, tried: filtered.length });
    }
  }

  if (requestedIndex >= 0) {
    if (requestedIndex >= filtered.length) {
      return JSON.stringify({ success: false, reason: ('Requested index ' + requestedIndex + ' is out of range'), tried: filtered.length });
    }
    filtered = [filtered[requestedIndex]];
  } else if (filtered.length > 1) {
    filtered = [filtered[0]];
  }

  const target = filtered[0];
  if (!target || !target.node) {
    return JSON.stringify({ success: false, reason: 'Candidate node could not be resolved', tried: filtered.length });
  }

  try {
    const element = target.node;
    if (!element.isConnected) {
      return JSON.stringify({ success: false, reason: 'Target element is detached', selector: target.selector, tag: target.tag, testid: target.testid });
    }

    element.scrollIntoView({ block: 'center', inline: 'center' });
    element.focus();

    if (action === 'hover') {
      const rect = element.getBoundingClientRect();
      const x = rect.width > 0 ? Math.max(1, rect.left + rect.width / 2) : 0;
      const y = rect.height > 0 ? Math.max(1, rect.top + rect.height / 2) : 0;
      const move = new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: x, clientY: y });
      const enter = new MouseEvent('mouseenter', { bubbles: true, cancelable: true, clientX: x, clientY: y });
      const over = new MouseEvent('mouseover', { bubbles: true, cancelable: true, clientX: x, clientY: y });
      element.dispatchEvent(move);
      element.dispatchEvent(enter);
      element.dispatchEvent(over);
      return JSON.stringify({ success: true, action: 'hover', usedSelector: target.selector, tag: target.tag, testid: target.testid, aria: target.aria });
    }

    if (action === 'click') {
      element.click();
      return JSON.stringify({ success: true, action: 'click', usedSelector: target.selector, tag: target.tag, testid: target.testid, aria: target.aria, title: target.title });
    }

    return JSON.stringify({ success: false, reason: ('Unsupported action: ' + action) });
  }
  catch (error) {
    return JSON.stringify({ success: false, reason: String(error), usedSelector: target.selector, action: action });
  }
})();
"@

    $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression
    return Convert-StepResult -Raw $raw
}

function Resolve-RealClickTarget {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string[]]$Selectors,
        [string]$PlaylistName,
        [string]$Text,
        [int]$Index = -1,
        [bool]$AllowFallback = $true
    )

    $selectorsJson = ConvertTo-Json -InputObject ([object[]]@($Selectors)) -Depth 20 -Compress
    $wantedJson = if ($PlaylistName) { $PlaylistName | ConvertTo-Json -Depth 20 -Compress } elseif ($Text) { $Text | ConvertTo-Json -Depth 20 -Compress } else { 'null' }
    $indexJson = [string]$Index
    $allowFallbackJson = if ($AllowFallback) { 'true' } else { 'false' }

    $expression = @"
(() => {
  const selectors = $selectorsJson;
  const wanted = String($wantedJson || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const requestedIndex = Number('$indexJson') >= 0 ? Number('$indexJson') : -1;
  const allowFallback = $allowFallbackJson;
  const normalize = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const exactDescendantText = (node, needle) => {
    if (!node || !node.querySelectorAll || !needle) return false;
    return Array.from(node.querySelectorAll('*')).some((child) => normalize(child.textContent) === needle);
  };
  const containsWholeWords = (value, needle) => {
    const words = normalize(value).split(/[^a-z0-9]+/).filter(Boolean);
    const wantedWords = normalize(needle).split(/[^a-z0-9]+/).filter(Boolean);
    if (!wantedWords.length || words.length < wantedWords.length) return false;
    return words.some((_, index) => wantedWords.every((word, offset) => words[index + offset] === word));
  };
  const labelOf = (node) => [
    node.getAttribute && node.getAttribute('aria-label'),
    node.getAttribute && node.getAttribute('title'),
    node.getAttribute && node.getAttribute('data-testid'),
    node.textContent
  ].filter(Boolean).join(' ');
  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    return !(style && (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0'));
  };
  const score = (node) => {
    if (!wanted) return 1;
    const label = normalize(labelOf(node));
    const href = normalize(node.getAttribute ? node.getAttribute('href') : '');
    if (label === wanted || href === wanted) return 12;
    if (exactDescendantText(node, wanted)) return 11;
    if (containsWholeWords(label, wanted) || containsWholeWords(href, wanted)) return 10;
    return 0;
  };
  const collect = [];
  const seen = new Set();
  const add = (selector) => {
    try {
      Array.from(document.querySelectorAll(selector)).forEach((node) => {
        if (!node || seen.has(node) || !node.isConnected || !visible(node)) return;
        seen.add(node);
        const nodeScore = score(node);
        if (wanted && nodeScore <= 0) return;
        const rect = node.getBoundingClientRect();
        collect.push({
          selector,
          score: nodeScore,
          tag: node.tagName,
          role: node.getAttribute ? node.getAttribute('role') : null,
          testid: node.getAttribute ? node.getAttribute('data-testid') : null,
          aria: node.getAttribute ? node.getAttribute('aria-label') : null,
          text: String(node.textContent || '').trim().slice(0, 220),
          href: node.getAttribute ? String(node.getAttribute('href') || '') : '',
          x: Math.round(rect.left + rect.width / 2),
          y: Math.round(rect.top + rect.height / 2),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        });
      });
    }
    catch (_) {}
  };
  (Array.isArray(selectors) ? selectors : [selectors]).forEach(add);
  if (!collect.length && allowFallback) {
    ['[role="row"]', '[role="listitem"]', '[role="button"]', '[role="link"]', 'a[href]', 'button', '[data-testid]'].forEach(add);
  }
  const available = collect.sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);
  if (!available.length) return { success: false, reason: 'No real-click target found', wanted, selectors, fallbackAttempted: allowFallback };
  const target = requestedIndex >= 0 ? available[requestedIndex] : available[0];
  if (!target) return { success: false, reason: 'Real-click target index out of range', wanted, count: available.length };
  return { success: true, target, candidates: available.slice(0, 10) };
})()
"@

    return Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs 8000
}

function Invoke-RealElementClick {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string[]]$Selectors,
        [string]$PlaylistName,
        [string]$Text,
        [int]$Index = -1,
        [bool]$StrictTarget = $false
    )

    $resolved = Resolve-RealClickTarget -Session $Session -Selectors $Selectors -PlaylistName $PlaylistName -Text $Text -Index $Index -AllowFallback:(-not $StrictTarget)
    if (-not $resolved -or $resolved.success -ne $true -or -not $resolved.target) {
        return $resolved
    }

    $x = [double]$resolved.target.x
    $y = [double]$resolved.target.y
    $moveParams = @{ type = 'mouseMoved'; x = $x; y = $y; button = 'none' } | ConvertTo-Json -Depth 10 -Compress
    $pressParams = @{ type = 'mousePressed'; x = $x; y = $y; button = 'left'; clickCount = 1 } | ConvertTo-Json -Depth 10 -Compress
    $releaseParams = @{ type = 'mouseReleased'; x = $x; y = $y; button = 'left'; clickCount = 1 } | ConvertTo-Json -Depth 10 -Compress

    Invoke-Cdp -Session $Session -Method 'Input.dispatchMouseEvent' -ParamsJson $moveParams -TimeoutMs 5000 | Out-Null
    Invoke-Cdp -Session $Session -Method 'Input.dispatchMouseEvent' -ParamsJson $pressParams -TimeoutMs 5000 | Out-Null
    Start-Sleep -Milliseconds 80
    Invoke-Cdp -Session $Session -Method 'Input.dispatchMouseEvent' -ParamsJson $releaseParams -TimeoutMs 5000 | Out-Null

    return [ordered]@{
        success = $true
        action = 'realClick'
        x = $x
        y = $y
        target = $resolved.target
        candidates = $resolved.candidates
    }
}

function Invoke-RealElementHover {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string[]]$Selectors,
        [string]$PlaylistName,
        [string]$Text,
        [int]$Index = -1,
        [bool]$StrictTarget = $true
    )

    $resolved = Resolve-RealClickTarget -Session $Session -Selectors $Selectors -PlaylistName $PlaylistName -Text $Text -Index $Index -AllowFallback:(-not $StrictTarget)
    if (-not $resolved -or $resolved.success -ne $true -or -not $resolved.target) {
        return $resolved
    }

    $x = [double]$resolved.target.x
    $y = [double]$resolved.target.y
    $moveParams = @{ type = 'mouseMoved'; x = $x; y = $y; button = 'none' } | ConvertTo-Json -Depth 10 -Compress
    Invoke-Cdp -Session $Session -Method 'Input.dispatchMouseEvent' -ParamsJson $moveParams -TimeoutMs 5000 | Out-Null
    Start-Sleep -Milliseconds 250

    return [ordered]@{
        success = $true
        action = 'realHover'
        x = $x
        y = $y
        target = $resolved.target
        candidates = $resolved.candidates
    }
}

function Invoke-RealElementDrag {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string[]]$Selectors,
        [string]$PlaylistName,
        [string]$Text,
        [int]$Index = -1,
        [double]$DeltaX = 72,
        [double]$DeltaY = 38,
        [double]$TargetRatio = -1
    )

    $selectorsJson = ($Selectors | ConvertTo-Json -Depth 20 -Compress)
    $indexJson = [string]$Index
    $resolved = Invoke-CdpEvaluate -Session $Session -TimeoutMs 8000 -Expression @"
(() => {
  const selectors = $selectorsJson;
  const requestedIndex = Number('$indexJson') >= 0 ? Number('$indexJson') : 0;
  const visible = (node) => {
    if (!node || !node.getBoundingClientRect) return false;
    const rect = node.getBoundingClientRect();
    if (!rect || rect.width < 2 || rect.height < 2) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
    if (style && (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0')) return false;
    return true;
  };
  const collect = [];
  for (const selector of selectors) {
    try {
      Array.from(document.querySelectorAll(selector)).forEach((node) => {
        if (!node || !node.isConnected || !visible(node)) return;
        const rect = node.getBoundingClientRect();
        collect.push({
          selector,
          tag: node.tagName,
          text: String(node.textContent || '').trim().slice(0, 220),
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          x: Math.round(rect.left + Math.min(rect.width - 4, Math.max(4, rect.width * 0.35))),
          y: Math.round(rect.top + Math.min(rect.height - 4, Math.max(4, rect.height * 0.5))),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        });
      });
    }
    catch (_) {}
  }
  const target = collect[requestedIndex] || collect[0] || null;
  if (!target) return { success: false, reason: 'No real-drag target found', selectors };
  return { success: true, target, candidates: collect.slice(0, 10) };
})()
"@
    if (-not $resolved -or $resolved.success -ne $true -or -not $resolved.target) {
        return $resolved
    }

    $startX = [double]$resolved.target.x
    $startY = [double]$resolved.target.y
    if ($TargetRatio -ge 0 -and $TargetRatio -le 1) {
        $targetWidth = [double]$resolved.target.width
        $targetLeft = [double]$resolved.target.left
        $endX = $targetLeft + [Math]::Min(
            [Math]::Max(2, $targetWidth - 2),
            [Math]::Max(2, $targetWidth * $TargetRatio)
        )
        $endY = $startY
    }
    else {
        $endX = $startX + $DeltaX
        $endY = $startY + $DeltaY
    }
    $midX = $startX + (($endX - $startX) / 2)
    $midY = $startY + (($endY - $startY) / 2)

    $events = @(
        @{ type = 'mouseMoved'; x = $startX; y = $startY; button = 'none' },
        @{ type = 'mousePressed'; x = $startX; y = $startY; button = 'left'; buttons = 1; clickCount = 1 },
        @{ type = 'mouseMoved'; x = $midX; y = $midY; button = 'left'; buttons = 1 },
        @{ type = 'mouseMoved'; x = $endX; y = $endY; button = 'left'; buttons = 1 },
        @{ type = 'mouseReleased'; x = $endX; y = $endY; button = 'left'; buttons = 0; clickCount = 1 }
    )

    foreach ($event in $events) {
        $params = $event | ConvertTo-Json -Depth 10 -Compress
        Invoke-Cdp -Session $Session -Method 'Input.dispatchMouseEvent' -ParamsJson $params -TimeoutMs 5000 | Out-Null
        Start-Sleep -Milliseconds 40
    }

    return [ordered]@{
        success = $true
        action = 'realDrag'
        startX = $startX
        startY = $startY
        endX = $endX
        endY = $endY
        deltaX = $DeltaX
        deltaY = $DeltaY
        targetRatio = $TargetRatio
        target = $resolved.target
        candidates = $resolved.candidates
    }
}

function Invoke-FlowCondition {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$Condition,
        [int]$TimeoutMs = 10000,
        [int]$IntervalMs = 250,
        [hashtable]$FlowState = @{}
    )

    $conditionJson = Resolve-FlowExpression -Expression $Condition -Values $FlowState | ConvertTo-Json -Depth 20 -Compress
    $expression = @"
(() => {
  const source = $conditionJson;
  try {
    const fn = new Function('return (' + source + ')');
    const value = fn();
    return JSON.stringify({ pass: Boolean(value), value: value });
  }
  catch (error) {
    return JSON.stringify({ pass: false, error: String(error && error.message || error), value: false });
  }
})();
"@

    $deadline = (Get-Date).AddMilliseconds($TimeoutMs)
    do {
        $raw = Invoke-CdpEvaluate -Session $Session -Expression $expression -TimeoutMs ([Math]::Max(2000, [int]($TimeoutMs * 0.2)))
        $state = Convert-StepResult -Raw $raw
        $passed = $false
        if (($null -ne $state) -and ($state.PSObject.Properties.Name -contains 'pass')) {
            $passed = [System.Convert]::ToBoolean($state.pass)
        }
        if ($passed) {
            return $state
        }
        if ($state -and $state.error -and $state.error -notlike 'ReferenceError:*') {
            return $state
        }
        Start-Sleep -Milliseconds $IntervalMs
    } while ((Get-Date) -lt $deadline)

    return @{ pass = $false; value = $false; error = "Condition timeout after ${TimeoutMs}ms" }
}
