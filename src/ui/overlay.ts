import type * as THREE from 'three';

/**
 * In-game UI overlay, styled after the Messenger reference shots in
 * `Messenger Gameplay_UI/` (see CLAUDE.md §UI Target): full-bleed viewport,
 * icon-only white rounded tiles with soft shadows, pinned to the right edge.
 * Top-right: menu button → building-navigation panel (drives the Phase 3
 * highlight outlines). Bottom-right: help, respawn, fullscreen.
 *
 * Pure DOM — it never touches the scene directly; every mutation goes through
 * the callbacks so the caller keeps the render loop's invalidation contract.
 */

export interface OverlayActions {
  /** Highlightable building meshes (placeholder set, or tagged real assets). */
  buildings: THREE.Mesh[];
  isHighlighted(building: THREE.Mesh): boolean;
  /** Toggle the navigation outline; must invalidate the render loop. */
  toggleHighlight(building: THREE.Mesh): void;
  /** Return the avatar to spawn; must wake the render loop. */
  respawn(): void;
}

const ICONS = {
  // Three-line list with bullet dots, like the reference's menu tile.
  menu: '<circle cx="4.5" cy="6" r="1.6" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1.6" fill="currentColor" stroke="none"/><path d="M9 6h11M9 12h11M9 18h11"/>',
  help: '<path d="M9 9.2a3.1 3.1 0 1 1 5 2.5c-.9.7-1.9 1.2-1.9 2.6"/><circle cx="12" cy="17.6" r="1.3" fill="currentColor" stroke="none"/>',
  respawn: '<path d="M12 21s-6.2-5.5-6.2-10.2a6.2 6.2 0 1 1 12.4 0C18.2 15.5 12 21 12 21z"/><circle cx="12" cy="10.6" r="2.2"/>',
  fullscreen: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
} as const;

export function createOverlay(actions: OverlayActions): void {
  const topRight = container('ui-top-right');
  const bottomRight = container('ui-bottom-right');

  const buildingsPanel = createBuildingsPanel(actions);
  const helpCard = createHelpCard();
  const panels = [buildingsPanel, helpCard];
  const openOnly = (panel: HTMLElement | null): void => {
    for (const p of panels) p.hidden = p !== panel || !p.hidden;
  };

  const menuButton = iconButton(ICONS.menu, 'Buildings');
  menuButton.addEventListener('click', () => {
    if (buildingsPanel.hidden) refreshBuildingRows(buildingsPanel, actions);
    openOnly(buildingsPanel);
  });
  topRight.appendChild(menuButton);

  const helpButton = iconButton(ICONS.help, 'Controls');
  helpButton.addEventListener('click', () => openOnly(helpCard));
  bottomRight.appendChild(helpButton);

  const respawnButton = iconButton(ICONS.respawn, 'Return to spawn');
  respawnButton.addEventListener('click', () => actions.respawn());
  bottomRight.appendChild(respawnButton);

  if (document.fullscreenEnabled) {
    const fullscreenButton = iconButton(ICONS.fullscreen, 'Fullscreen');
    fullscreenButton.addEventListener('click', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen();
    });
    bottomRight.appendChild(fullscreenButton);
  }

  // Tapping the 3D view dismisses any open panel, keeping the screen clean.
  document.querySelector('#scene')?.addEventListener('pointerdown', () => openOnly(null));

  document.body.append(topRight, bottomRight, ...panels);
}

function container(className: string): HTMLDivElement {
  const div = document.createElement('div');
  div.className = className;
  return div;
}

function iconButton(iconPaths: string, label: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.className = 'ui-btn';
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML =
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ` +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths}</svg>`;
  return button;
}

function createBuildingsPanel(actions: OverlayActions): HTMLDivElement {
  const panel = container('ui-panel');
  panel.hidden = true;
  const heading = document.createElement('h2');
  heading.textContent = 'Buildings';
  panel.appendChild(heading);
  const list = container('ui-panel-list');
  panel.appendChild(list);
  refreshBuildingRows(panel, actions);
  return panel;
}

/** Rebuilt on every open so rows reflect highlights toggled by canvas clicks. */
function refreshBuildingRows(panel: HTMLElement, actions: OverlayActions): void {
  const list = panel.querySelector('.ui-panel-list')!;
  list.replaceChildren();

  if (actions.buildings.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'ui-panel-empty';
    empty.textContent = 'No tagged buildings in this build yet.';
    list.appendChild(empty);
    return;
  }

  for (const building of actions.buildings) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'ui-row';
    // OSM-named buildings carry a label in userData; anonymous footprints
    // fall back to their way-id mesh name.
    row.textContent =
      typeof building.userData.label === 'string'
        ? building.userData.label
        : building.name.replace(/\s*\(stand-in\)$/, '').replace(/^Building_/, 'Block ');
    row.classList.toggle('is-on', actions.isHighlighted(building));
    row.addEventListener('click', () => {
      actions.toggleHighlight(building);
      row.classList.toggle('is-on', actions.isHighlighted(building));
    });
    list.appendChild(row);
  }
}

function createHelpCard(): HTMLDivElement {
  const card = container('ui-panel ui-help');
  card.hidden = true;
  card.innerHTML = `
    <h2>Controls</h2>
    <dl>
      <dt>Move</dt><dd>WASD / arrow keys, or drag the left half on touch</dd>
      <dt>Camera</dt><dd>Drag the view (right half on touch)</dd>
      <dt>Highlight</dt><dd>Tap a building, or pick it from the menu</dd>
    </dl>`;
  return card;
}
