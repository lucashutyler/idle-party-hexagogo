import * as THREE from 'three';
import {
  HexGrid,
  HexTile,
  HEX_SIZE,
  pixelToCube,
  offsetToCube,
  cubeDistance,
  cubeToPixel,
  cubeToOffset,
} from '@idle-party-rpg/shared';
import type {
  GuildWarRoomMark,
  ServerStateMessage,
  ServerPartyState,
  BattleVisual,
  OtherPlayerState,
  WorldTileDefinition,
  MapTransitionLink,
  OffsetCoord,
  PixelCoord,
} from '@idle-party-rpg/shared';
import { classIconHtml } from '@idle-party-rpg/shared';
import type { ClientBoss, EmoteDefinition, PlayerLook } from '@idle-party-rpg/shared';
import { SceneryCache } from '../network/SceneryCache';
import type { WorldCache } from '../network/WorldCache';
import { artworkUrl, placeholderInitials, renderTrackedImg } from './assets';
import { COAST_OFFSET_Y, COAST_PAD, MapBaker, SEA_COLOR, createSeaFallbackCanvas } from './MapBaker';
import { bakeRoomsOf } from './bakeRooms';
import { lodForZoom, outsideFollowFrame, pickZoneLabels, zoneLabelAnchors } from './mapTerrain';
import type { LabelObstacle, ZoneLabelAnchor } from './mapTerrain';
import { textScale } from './textSize';
import { playEmoteMotion, showEmoteBubble } from './emoteMotion';
import { reducedMotion } from './motion';
import { escapeHtml } from './ItemIcon';
import { setHtml } from './render';
import { LOCKED_DETAIL, ROOM_ICONS, compactActions, getRoomActions, lockTravel, questMarks, questPipClass } from './RoomActions';
import type { QuestMarks, RoomAction } from './RoomActions';
import { mainBeaconRooms, pendingVisitTargets, questMarkerKey } from './QuestTargets';
import type { VisitTarget } from './QuestTargets';
import { lockPreviewKey } from './RoomEntryCheck';
import { bossIcon, bossLine, bossStateText, currentBosses, isBossUp } from './bossText';
import { CONTESTED_ICON, GUILD_ROOM_ICON, contestedText, ownerText } from './guildWarText';
import { PARTY_FOG_DETAIL, PARTY_FOG_ICON, partyFogPath, sameRoomIds } from './partyFog';
import { MONSTERS_ICON, metMonstersText } from './metMonsters';
import { edgeArrowPlacement } from './mapEdgeArrow';
import type { ScreenRect } from './mapEdgeArrow';
import { spokenRoom } from './mapCursor';
import { isPageZoomed } from './pageZoom';
import { guildTagOf, mentorOf, wantsPartyOf } from './guildTag';
import { rosterLookOf } from './look';
import { lookBookOf } from './tileLooks';

export interface TileClickInfo {
  /** The map the room is on: the drawn map, which may be one the player is only viewing. */
  mapId: string;
  tileId: string | null;
  col: number;
  row: number;
  tileType: string;
  zoneName: string;
  roomName: string;
  zoneId: string;
  isTraversable: boolean;
  isUnlocked: boolean;
  isSameZone: boolean;
  isCurrentTile: boolean;
  playersHere: { username: string; className?: string; guildTag?: string; partyId?: string; dungeonName?: string; wantsParty?: boolean; mentor?: boolean; look?: PlayerLook }[];
  partyMemberUsernames: string[];
  dungeonId?: string;
  /** Titles of the main-story quests the room is marked in gold for. */
  mainStory?: string[];
  /** Explored by the viewer but not by everyone in the party. */
  partyFog?: boolean;
}

/** Whether the party would be refused, as far as the client can tell. Asked again only when `lockPreviewKey` moves. */
export interface MapLockChecks {
  room(tile: HexTile, state: ServerStateMessage): boolean;
  travel(link: MapTransitionLink, state: ServerStateMessage): boolean;
}

const MIN_ZOOM = 0.4;
/** Kept clear around the party and a searched room when both are shown. */
const FIT_MARGIN_PX = 40;
const TOOLTIP_MONSTERS = 3;
const MAX_ZOOM = 2.5;
/** A pinch from about this far out, squeezed to this share of where it began, asks for more than the map has. */
const PAST_END_FROM = MIN_ZOOM * 1.1;
const PAST_END_RATIO = 0.7;
const NEW_WHEEL_GESTURE_MS = 250;
const ZOOM_STEPS = [0.4, 0.65, 1.0, 1.5, 2.5] as const;
const ZOOM_STORAGE_KEY = 'mapZoom2';
const PHONE_DEFAULT_ZOOM = 0.65;
const DESKTOP_DEFAULT_ZOOM = 1;
const PHONE_SHORT_SIDE_PX = 600;

const OVERDRAG_FACTOR = 0.25;
const SPRING_DURATION = 250;
const FOLLOW_TWEEN_MS = 300;
const ZOOM_TWEEN_MS = 140;
const DRAG_THRESHOLD = 5;

const BAKE_BUDGET_MS = 8;
const ART_PATCH_MS = 200;
/** Each upload is the whole terrain texture, so art waits for a lull in arrivals, up to the longest wait. */
const ART_UPLOAD_QUIET_MS = 1500;
const ART_UPLOAD_MAX_WAIT_MS = 5000;
const ART_UPLOAD_RETRY_MS = 300;
const MAX_DPR = 2;
const FALLBACK_MAX_TEXTURE = 8192;

const PARCHMENT_MIN_SIZE = 8000;
const PARCHMENT_TILE_PX = 256;
/** Share of the camera's motion the sea plane absorbs, so it reads as a deeper layer. */
const PARCHMENT_PARALLAX = 0.3;
const PARCHMENT_VIEW_MARGIN = 2500;

/** World units around the view that room art loads ahead of a pan. */
const ART_VIEW_MARGIN = HEX_SIZE * 2;

const LABEL_CLEAR_X_PX = 72;
const LABEL_CLEAR_Y_PX = 30;
const MARKER_ICON_HALF_W = 9;
const MARKER_PAD_HALF_W = 6;
const MARKER_HALF_H = 11;
const MARKER_PIP_HALF = 6;
const MARKER_GROW_ZOOM = 0.75;
const MARKER_MAX_GROW = 1.8;
const GUILD_TAG_CHAR_HALF_W = 4.5;
const GUILD_TAG_PAD_HALF_W = 6;
const GUILD_TAG_HALF_H = 8;
/** From the middle of the hex up to the middle of the tag; `.three-map-guild-tag` in map.css sets it. */
const GUILD_TAG_RISE = 26;
const TOOLTIP_MARGIN = 4;
const MAX_EMOTE_BUBBLES = 4;
const QUEST_TARGET_ICON = '📜';
const MAIN_STORY_ICON = '★';
/** Keeps the 44px arrow whole inside the map. */
const EDGE_ARROW_INSET = 30;

interface TileOccupancy {
  col: number;
  row: number;
  count: number;
  inDungeon: boolean;
}

interface CameraAnim {
  startX: number;
  startY: number;
  startZoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
  startTime: number;
  duration: number;
  /** Whether a press that stops it partway stores the zoom it had reached. */
  savesZoom: boolean;
}

function easeOutCubic(t: number): number {
  const u = 1 - t;
  return 1 - u * u * u;
}

/** How far the camera must move for a screen position to clear the edges of a span; centres it when it can't fit. */
function revealNudge(pos: number, span: number, margin: number): number {
  if (span < margin * 2) return pos - span / 2;
  if (pos + margin > span) return pos + margin - span;
  return pos < margin ? pos - margin : 0;
}

/** Pattern units are world units, so the hatch runs on unbroken from room to room. */
function partyFogSvg(path: string): string {
  return '<svg class="three-map-party-fog-svg" width="1" height="1">'
    + '<defs><pattern id="three-map-party-fog-hatch" patternUnits="userSpaceOnUse" width="14" height="14" patternTransform="rotate(45)">'
    + '<rect class="three-map-party-fog-tint" width="14" height="14"/><path class="three-map-party-fog-line" d="M7 0V14M0 7H14"/></pattern></defs>'
    + `<path d="${path}" fill="url(#three-map-party-fog-hatch)"/></svg>`;
}

function hexOutlineSvg(strokeAttrs = ''): string {
  return `<svg viewBox="-40 -35 80 70" width="80" height="70" preserveAspectRatio="xMidYMid meet">
    <polygon points="40,0 20,34.64 -20,34.64 -40,0 -20,-34.64 20,-34.64" fill="none" stroke="currentColor" stroke-width="3"${strokeAttrs} />
  </svg>`;
}

/** A dark line under a light one, so it shows on any terrain. */
function cursorSvg(): string {
  const points = '34,0 17,29.44 -17,29.44 -34,0 -17,-29.44 17,-29.44';
  return '<svg viewBox="-40 -35 80 70" width="80" height="70" aria-hidden="true">'
    + `<polygon class="three-map-cursor-under" points="${points}"/><polygon class="three-map-cursor-line" points="${points}"/></svg>`;
}

export class ThreeWorldMap {
  private container: HTMLElement;
  private worldCache: WorldCache;

  private canvas: HTMLCanvasElement;
  private overlay: HTMLDivElement;
  private partyEl: HTMLDivElement;
  private partyInnerEl: HTMLDivElement;
  private emotesEl: HTMLDivElement;
  private partyFogEl: HTMLDivElement;
  private guildRoomsEl: HTMLDivElement;
  private bossesEl: HTMLDivElement;
  private hoverEl: HTMLDivElement;
  private selectedEl: HTMLDivElement;
  private cursorEl: HTMLDivElement;
  private pathEl: HTMLDivElement;
  private questTargetsEl: HTMLDivElement;
  private locksEl: HTMLDivElement;
  private markersEl: HTMLDivElement;
  private flagsEl: HTMLDivElement;
  private labelsEl: HTMLDivElement;
  /** Screen-space, so the arrow in it stays at the edge whatever the camera does. */
  private edgeEl: HTMLDivElement;
  private edgeArrowEl: HTMLButtonElement;
  private edgeArrowKey = '';
  /** What a docked sheet covers, off the right or bottom of the map. */
  private edgeInsets = { right: 0, bottom: 0 };
  /** Controls over the map the arrow keeps clear of, and their boxes as last measured, in map pixels. */
  private edgeAvoidEls: HTMLElement[] = [];
  private edgeAvoid: ScreenRect[] = [];
  private edgeAvoidObserver?: ResizeObserver;
  private tooltipEl: HTMLDivElement;
  private tooltipKey = '';

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;

  private parchmentMesh: THREE.Mesh | null = null;
  private parchmentMaterial: THREE.MeshBasicMaterial;
  private parchmentTexture: THREE.Texture | null = null;
  private parchmentSize = PARCHMENT_MIN_SIZE;
  private parchmentMapId: string | null = null;
  private seaIsFallback = false;

  private coastMesh: THREE.Mesh | null = null;
  private coastMaterial: THREE.MeshBasicMaterial;
  private coastTexture: THREE.CanvasTexture | null = null;
  private terrainMesh: THREE.Mesh | null = null;
  private terrainMaterial: THREE.MeshBasicMaterial;
  private terrainTexture: THREE.CanvasTexture | null = null;
  private terrainTextureSize = '';
  private fogMesh: THREE.Mesh | null = null;
  private fogMaterial: THREE.MeshBasicMaterial;
  private fogTexture: THREE.CanvasTexture | null = null;
  private fogTextureSize = '';
  private meshBoundsKey = '';

  private baker: MapBaker;
  private scenery: SceneryCache;
  private terrainDirty = true;
  private coastDirty = true;
  private fogDirty = true;
  private terrainReady = false;
  private bakeRafId: number | null = null;
  private paused = false;
  private sizedWidth = 0;
  private sizedHeight = 0;
  private artPatchTimer: ReturnType<typeof setTimeout> | null = null;
  private artUploadTimer: ReturnType<typeof setTimeout> | null = null;
  private artUploadDeadline: number | null = null;
  private artUploadPending = false;

  private grid: HexGrid = new HexGrid();
  /** The map `grid` was built from; a world reload can move WorldCache's current map without a rebuild. */
  private gridMapId = '';
  private worldTileDefs = new Map<string, WorldTileDefinition>();
  /** A map the player is looking at instead of the party's; null follows the party. */
  private viewedMapId: string | null = null;

  /** World point at screen centre. Maps to camera.position (x, -y) and camera.zoom. */
  private camWorldX = 0;
  private camWorldY = 0;
  private zoom = 1;
  private zoomInitialized = false;
  private lod = '';
  private settledZoom = '';
  private camAnim: CameraAnim | null = null;
  private following = true;
  private onFollowChangeFn?: (following: boolean) => void;

  private playerCol = 0;
  private playerRow = 0;
  private currentZone = '';
  private lastSocial: ServerStateMessage['social'] | null = null;
  private partyMemberUsernames: string[] = [];
  private lastOtherPlayers: OtherPlayerState[] = [];
  /** Players outside the viewer's party, per "col,row" in the current zone. */
  private othersByTile = new Map<string, TileOccupancy>();
  private currentBattleVisual: BattleVisual = 'none';

  /** Room-action markers on explored rooms, keyed by "col,row". */
  private roomActions = new Map<string, RoomAction[]>();
  private questMarks: QuestMarks = questMarks();
  /** Quests sending the party to each room, keyed by room GUID. */
  private questTargets = new Map<string, VisitTarget>();
  /** Side quests sending the party to explored rooms on the current map, keyed by "col,row". */
  private questTargetsByRoom = new Map<string, string[]>();
  /** Main-story titles per gold-marked room, keyed by room GUID. */
  private beacons = new Map<string, string[]>();
  /** The same, for rooms on the current map, keyed by "col,row". */
  private beaconsByRoom = new Map<string, string[]>();
  private questMarkerKey = '';
  private trackedRoomId: string | null = null;
  /** The tracked room's world position on the drawn map. */
  private trackedSpot: { x: number; y: number } | null = null;
  private onTrackedRoomClickFn?: (tileId: string) => void;
  private markersDirty = true;
  private lockChecks: MapLockChecks | null = null;
  private monsterLookup: ((room: WorldTileDefinition) => string[] | null) | null = null;
  private lockKey = '';
  private locksDirty = true;
  /** Rooms with a padlock drawn, keyed by "col,row". */
  private lockedRooms = new Set<string>();
  private partyFogIds: readonly string[] = [];
  private partyFogGrid: HexGrid | null = null;
  private guildRoomsKey = '';
  private guildRoomsGrid: HexGrid | null = null;
  private bosses: readonly ClientBoss[] = [];
  private bossesKey = '';
  private bossesGrid: HexGrid | null = null;
  private bossesByRoom = new Map<string, ClientBoss>();
  private guildTagSpots: { x: number; y: number; chars: number }[] = [];
  private guildRoomLines = new Map<string, { tooltip: string; spoken: string }>();
  /** Rooms shaded as explored by the viewer but not by the whole party, keyed by "col,row". */
  private partyFogRooms = new Set<string>();
  private zoneAnchors: ZoneLabelAnchor[] = [];
  private markerSpots: { x: number; y: number; icons: number }[] = [];

  private partyRendered = false;
  private partyTargetCol = 0;
  private partyTargetRow = 0;
  private serverPath: { col: number; row: number }[] = [];
  /** The leg ends at a door, not at the destination. */
  private pathEndsAtDoor = false;

  private hoverCol: number | null = null;
  private hoverRow: number | null = null;
  private mousePixelX = 0;
  private mousePixelY = 0;

  private pointerActive = false;
  private roomSelected = false;
  private isDragging = false;
  private dragStartClientX = 0;
  private dragStartClientY = 0;
  private dragStartCamX = 0;
  private dragStartCamY = 0;
  private dragDistance = 0;

  private pinchStartDistance = 0;
  private pinchStartZoom = 1;
  private pinchStartCenterX = 0;
  private pinchStartCenterY = 0;
  private pinchStartCamX = 0;
  private pinchStartCamY = 0;
  private isPinching = false;
  /** A touch sequence that ever had two fingers down must never end in a tap. */
  private pinchedThisTouch = false;
  private pinchedPastEnd = false;
  private lastWheelAt = -Infinity;
  private onZoomPastEnd?: () => void;
  private lastTouch: { x: number; y: number } | null = null;

  private onTileClickFn?: (info: TileClickInfo) => void;
  private onBackgroundClickFn?: (blocked: boolean) => void;

  private destroyed = false;
  private isFirstState = true;
  private resizeObserver?: ResizeObserver;
  private resizeHandler: () => void;
  private windowMouseMove: (e: MouseEvent) => void;
  private windowMouseUp: (e: MouseEvent) => void;

  private renderQueued = false;
  private animRafId: number | null = null;

  constructor(container: HTMLElement, worldCache: WorldCache) {
    this.container = container;
    this.worldCache = worldCache;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'three-world-map';
    this.container.appendChild(this.canvas);

    this.overlay = document.createElement('div');
    this.overlay.className = 'three-map-overlay';
    this.container.appendChild(this.overlay);

    this.partyFogEl = this.addOverlayLayer('three-map-party-fog');
    this.partyFogEl.setAttribute('aria-hidden', 'true');

    this.hoverEl = this.addOverlayLayer('three-map-hover');
    this.hoverEl.innerHTML = hexOutlineSvg();
    this.hoverEl.style.display = 'none';

    this.selectedEl = this.addOverlayLayer('three-map-selected');
    this.selectedEl.innerHTML = hexOutlineSvg();
    this.selectedEl.style.display = 'none';

    this.cursorEl = this.addOverlayLayer('three-map-cursor');
    this.cursorEl.innerHTML = cursorSvg();
    this.cursorEl.style.display = 'none';

    this.pathEl = this.addOverlayLayer('three-map-path');
    this.questTargetsEl = this.addOverlayLayer('three-map-quest-targets');
    this.locksEl = this.addOverlayLayer('three-map-locks');
    this.guildRoomsEl = this.addOverlayLayer('three-map-guild-rooms');
    this.guildRoomsEl.setAttribute('aria-hidden', 'true');
    this.locksEl.setAttribute('aria-hidden', 'true');
    this.bossesEl = this.addOverlayLayer('three-map-bosses');
    this.bossesEl.setAttribute('aria-hidden', 'true');
    this.labelsEl = this.addOverlayLayer('three-map-zone-labels');
    this.markersEl = this.addOverlayLayer('three-map-markers');
    this.flagsEl = this.addOverlayLayer('three-map-flags');

    this.partyEl = this.addOverlayLayer('three-map-party');
    this.partyInnerEl = document.createElement('div');
    this.partyInnerEl.className = 'three-map-party-inner';
    this.partyEl.appendChild(this.partyInnerEl);
    this.emotesEl = document.createElement('div');
    this.emotesEl.className = 'three-map-emotes';
    this.partyEl.appendChild(this.emotesEl);
    this.partyEl.style.display = 'none';

    this.edgeEl = document.createElement('div');
    this.edgeEl.className = 'three-map-edge';
    this.edgeArrowEl = document.createElement('button');
    this.edgeArrowEl.type = 'button';
    this.edgeArrowEl.className = 'three-map-beacon-arrow';
    this.edgeArrowEl.title = 'Show your main-story goal';
    this.edgeArrowEl.setAttribute('aria-label', 'Show your main-story goal');
    this.edgeArrowEl.innerHTML = '<span class="three-map-beacon-arrow-pointer" aria-hidden="true"></span>'
      + `<span class="three-map-beacon-arrow-star" aria-hidden="true">${MAIN_STORY_ICON}</span>`;
    this.edgeArrowEl.hidden = true;
    for (const ev of ['pointerdown', 'mousedown', 'touchstart', 'click'] as const) {
      this.edgeArrowEl.addEventListener(ev, e => e.stopPropagation());
    }
    this.edgeArrowEl.addEventListener('click', () => {
      if (this.trackedRoomId) this.onTrackedRoomClickFn?.(this.trackedRoomId);
    });
    this.edgeEl.appendChild(this.edgeArrowEl);
    this.container.appendChild(this.edgeEl);

    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'canvas-map-tooltip';
    this.tooltipEl.style.display = 'none';
    this.container.appendChild(this.tooltipEl);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
    });
    this.renderer.setClearColor(new THREE.Color(SEA_COLOR), 1);
    this.renderer.setPixelRatio(Math.min(MAX_DPR, window.devicePixelRatio || 1));

    this.scene = new THREE.Scene();
    // The frustum spans CSS pixels, so screen math matches the DOM overlay 1:1.
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
    this.camera.position.z = 100;

    this.parchmentMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(SEA_COLOR),
      depthWrite: false,
      transparent: false,
    });
    this.coastMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
    });
    this.terrainMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false });
    this.fogMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false });

    this.baker = new MapBaker(() => this.scheduleArtPatch());
    this.scenery = new SceneryCache(view => this.baker.setScenery(view));
    this.grid = this.buildGridFromCache(true);
    this.loadParchment(this.worldCache.getCurrentMapId());

    this.windowMouseMove = (e) => {
      if (this.pointerActive) this.onPointerMove(e.clientX, e.clientY);
    };
    this.windowMouseUp = (e) => {
      if (!this.pointerActive) return;
      this.pointerActive = false;
      this.onPointerUp(e.clientX, e.clientY);
    };
    this.attachInput();

    this.canvas.addEventListener('webglcontextrestored', () => {
      this.coastDirty = true;
      this.requestRender();
    });

    this.resizeHandler = () => this.handleResize();
    window.addEventListener('resize', this.resizeHandler);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
    this.handleResize();
  }


  setOnTileClick(fn: (info: TileClickInfo) => void): void {
    this.onTileClickFn = fn;
  }

  /** Taps on the sea or on nothing at all, and on a room that can't be walked into (`blocked`). */
  setOnBackgroundClick(fn: (blocked: boolean) => void): void {
    this.onBackgroundClickFn = fn;
  }

  /** Padlocks rooms and exits these checks refuse, from the next state on. */
  setLockCheck(checks: MapLockChecks | null): void {
    this.lockChecks = checks;
    this.locksDirty = true;
  }

  /** Names the monsters met in a found room for its tooltip; null while that isn't known. */
  setMonsterLookup(lookup: (room: WorldTileDefinition) => string[] | null): void {
    this.monsterLookup = lookup;
  }

  /** Draw `mapId` instead of the party's map from the next state on; null goes back to the party's. */
  setViewedMap(mapId: string | null): void {
    this.viewedMapId = mapId;
  }

  /** The room the edge arrow points at while it is off screen. Null, or a room not on the drawn map, shows no arrow. */
  setTrackedRoom(tileId: string | null): void {
    const def = tileId ? this.worldCache.getTileByGuid(tileId) : undefined;
    const roomId = def && def.mapId === this.gridMapId ? def.id : null;
    const spot = roomId && def ? cubeToPixel(offsetToCube(def)) : null;
    if (roomId === this.trackedRoomId && spot?.x === this.trackedSpot?.x && spot?.y === this.trackedSpot?.y) return;
    this.trackedRoomId = roomId;
    this.trackedSpot = spot;
    this.updateEdgeArrow(this.sizedWidth, this.sizedHeight);
  }

  /** What a sheet docked over the map covers: the arrow stays out of it, and a room under it counts as off screen. */
  setEdgeArrowInsets(insets: { right: number; bottom: number }): void {
    if (insets.right === this.edgeInsets.right && insets.bottom === this.edgeInsets.bottom) return;
    this.edgeInsets = { right: insets.right, bottom: insets.bottom };
    // The sheet lifts the controls over the map without resizing them, so no observer sees them move.
    this.remeasureEdgeArrow();
  }

  /** A control over the map that the edge arrow keeps clear of, measured whenever its size changes. */
  avoidWithEdgeArrow(el: HTMLElement): void {
    if (this.edgeAvoidEls.includes(el)) return;
    this.edgeAvoidEls.push(el);
    if (typeof ResizeObserver !== 'undefined') {
      this.edgeAvoidObserver ??= new ResizeObserver(() => this.remeasureEdgeArrow());
      this.edgeAvoidObserver.observe(el);
    }
    this.remeasureEdgeArrow();
  }

  /** Told when the edge arrow is tapped, with the room it points at. */
  setOnTrackedRoomClick(fn: (tileId: string) => void): void {
    this.onTrackedRoomClickFn = fn;
  }

  /** The map on screen. */
  get drawnMapId(): string {
    return this.gridMapId;
  }

  get isFollowing(): boolean {
    return this.following;
  }

  /** Told whenever the camera starts or stops following the party. */
  setOnFollowChange(fn: (following: boolean) => void): void {
    this.onFollowChangeFn = fn;
    fn(this.following);
  }

  /** The room outlined as selected; null clears it. */
  setSelectedRoom(room: { col: number; row: number } | null): void {
    const released = this.roomSelected && room === null;
    this.roomSelected = room !== null;
    if (!room) {
      this.selectedEl.style.display = 'none';
      // The camera held still while the room was selected, and the party may have walked on.
      if (released && this.following) this.followParty();
      return;
    }
    const p = cubeToPixel(offsetToCube(room));
    this.selectedEl.style.display = '';
    this.selectedEl.style.left = `${p.x}px`;
    this.selectedEl.style.top = `${p.y}px`;
  }

  /** The room outlined as the keyboard's; null hides the outline. */
  setCursor(room: OffsetCoord | null): void {
    this.cursorEl.style.display = room ? '' : 'none';
    if (!room) return;
    const p = cubeToPixel(offsetToCube(room));
    this.cursorEl.style.left = `${p.x}px`;
    this.cursorEl.style.top = `${p.y}px`;
  }

  /** Every room on the drawn map that can be entered. */
  getRooms(): OffsetCoord[] {
    return this.grid.getAllTiles().filter(tile => tile.isTraversable).map(tile => cubeToOffset(tile.coord));
  }

  /** The party's room; null while the drawn map isn't the party's. */
  getPartyRoom(): OffsetCoord | null {
    return this.partyRendered ? { col: this.partyTargetCol, row: this.partyTargetRow } : null;
  }

  /** The room nearest the middle of the view, or of where the view is going. */
  getCentreRoom(): OffsetCoord | null {
    const x = this.camAnim?.targetX ?? this.camWorldX;
    const y = this.camAnim?.targetY ?? this.camWorldY;
    const distance = (room: OffsetCoord) => {
      const p = cubeToPixel(offsetToCube(room));
      return Math.hypot(p.x - x, p.y - y);
    };
    return this.getRooms().reduce<OffsetCoord | null>((best, room) => (!best || distance(room) < distance(best) ? room : best), null);
  }

  /** The room in words, telling no more than its tooltip does. */
  describeRoom(room: OffsetCoord): string {
    const info = this.getTileInfo(room.col, room.row);
    if (!info) return '';
    const key = `${room.col},${room.row}`;
    const offers = (this.roomActions.get(key) ?? []).map(action => `${action.name}${action.locked ? ', locked' : ''}`);
    return spokenRoom({
      room,
      found: info.isUnlocked ? {
        name: info.roomName || 'Unnamed room',
        zone: info.zoneName,
        offers: [...offers, ...(this.questTargetsByRoom.get(key) ?? []).map(name => `Quest: ${name}`)],
        others: this.countOthersAt(room.col, room.row),
        partyFog: !!info.partyFog,
        guildRoom: this.guildRoomLines.get(key)?.spoken,
        boss: this.spokenBoss(key),
      } : null,
      isCurrent: info.isCurrentTile,
      locked: this.lockedRooms.has(key),
      mainStory: info.mainStory ?? [],
      party: this.getPartyRoom(),
    });
  }

  /** Pans once a room comes near the edge of what the sheet leaves free, and then stops following the party. */
  keepRoomInView(room: OffsetCoord, insets: { right: number; bottom: number }): void {
    const width = this.canvasCssWidth() - insets.right;
    const height = this.canvasCssHeight() - insets.bottom;
    if (width <= 0 || height <= 0) return;
    const camX = this.camAnim?.targetX ?? this.camWorldX;
    const camY = this.camAnim?.targetY ?? this.camWorldY;
    const zoom = this.camAnim?.targetZoom ?? this.zoom;
    const p = cubeToPixel(offsetToCube(room));
    const sx = this.canvasCssWidth() / 2 + (p.x - camX) * zoom;
    const sy = this.canvasCssHeight() / 2 + (p.y - camY) * zoom;
    if (!outsideFollowFrame(sx, sy, width, height)) return;
    this.setFollowing(false);
    this.animateCamera(p.x + insets.right / 2 / zoom, p.y + insets.bottom / 2 / zoom, zoom, FOLLOW_TWEEN_MS, this.camAnim?.savesZoom ?? true);
  }

  /** Moves the view by screen pixels, for keyboard panning. */
  panBy(dx: number, dy: number): void {
    this.setFollowing(false);
    this.finishCameraAnim();
    this.camWorldX += dx / this.zoom;
    this.camWorldY += dy / this.zoom;
    this.clampCamWithOverdrag();
    this.springBackIfNeeded();
    this.requestRender();
  }

  /** Called when the player zooms out while the map is already as far out as it goes. */
  setOnZoomPastEnd(cb: () => void): void {
    this.onZoomPastEnd = cb;
  }

  adjustZoom(delta: number): void {
    const from = this.camAnim?.targetZoom ?? this.zoom;
    if (delta < 0 && from <= MIN_ZOOM) {
      this.onZoomPastEnd?.();
      return;
    }
    const target = this.nextZoomStep(from, delta > 0 ? 1 : -1);
    this.zoomAt(target, this.canvasCssWidth() / 2, this.canvasCssHeight() / 2);
  }

  private nextZoomStep(current: number, direction: 1 | -1): number {
    let nearestIdx = 0;
    let bestDelta = Infinity;
    for (let i = 0; i < ZOOM_STEPS.length; i++) {
      const d = Math.abs(ZOOM_STEPS[i] - current);
      if (d < bestDelta) { bestDelta = d; nearestIdx = i; }
    }
    const STICKY_THRESHOLD = 0.02;
    if (bestDelta > STICKY_THRESHOLD) {
      if (direction > 0) {
        for (const z of ZOOM_STEPS) if (z > current) return z;
        return ZOOM_STEPS[ZOOM_STEPS.length - 1];
      }
      for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) if (ZOOM_STEPS[i] < current) return ZOOM_STEPS[i];
      return ZOOM_STEPS[0];
    }
    const next = Math.max(0, Math.min(ZOOM_STEPS.length - 1, nearestIdx + direction));
    return ZOOM_STEPS[next];
  }

  applyServerState(state: ServerStateMessage, snap?: boolean): void {
    const shown = this.viewedMapId ?? state.currentMapId;
    const onPartyMap = shown === state.currentMapId;
    // A map switch never tweens: the two grids are unrelated.
    this.worldCache.setCurrentMap(shown);
    const mapChanged = shown !== this.gridMapId;
    const firstState = this.isFirstState;
    const shouldSnap = !!snap || firstState || mapChanged || (onPartyMap && this.partyJumped(state.party));
    if (mapChanged) {
      this.loadParchment(shown);
      this.grid = this.buildGridFromCache(true);
    }

    const unlockedChanged = this.worldCache.updateUnlocked(state.unlocked);
    if (unlockedChanged) {
      this.fogDirty = true;
      this.markersDirty = true;
      this.locksDirty = true;
      if (this.terrainReady) this.requestViewArt();
    }
    if (unlockedChanged && !mapChanged && !firstState) this.scenery.roomsFound();
    this.scenery.show(this.gridMapId);

    // Off the party's map there is no token; coming back, the first-render branch snaps it in.
    let partyMoved = false;
    if (onPartyMap) partyMoved = this.applyPartyState(state.party, shouldSnap);
    else this.partyRendered = false;
    this.currentBattleVisual = state.battle.visual;
    this.partyEl.dataset.dungeon = state.dungeon ? '1' : '0';
    this.updatePartyToken(state);

    this.playerCol = onPartyMap ? state.party.col : NaN;
    this.playerRow = onPartyMap ? state.party.row : NaN;
    const myTile = onPartyMap ? this.grid.getTile(offsetToCube({ col: state.party.col, row: state.party.row })) : undefined;
    const prevZone = this.currentZone;
    this.currentZone = myTile?.zone ?? '';
    const zoneChanged = this.currentZone !== prevZone;
    if (zoneChanged) this.fogDirty = true;

    this.lastSocial = state.social ?? null;
    this.partyMemberUsernames = (state.social?.party?.members ?? []).map(m => m.username);
    this.lastOtherPlayers = onPartyMap ? state.otherPlayers.filter(p => !p.mapId || p.mapId === state.currentMapId) : [];
    this.othersByTile = this.groupOtherPlayers();
    this.serverPath = onPartyMap ? state.party.path ?? [] : [];
    this.pathEndsAtDoor = onPartyMap && !!state.party.route;

    const marks = questMarks(state);
    const targets = pendingVisitTargets(state.activeQuests, state.questDefinitions, marks.main);
    const beacons = mainBeaconRooms(targets, state.questGuide, npcId => this.worldCache.getRoomsWithNpc(npcId));
    const markerKey = questMarkerKey(marks, targets, beacons);
    if (markerKey !== this.questMarkerKey) {
      this.questMarkerKey = markerKey;
      this.questMarks = marks;
      this.questTargets = targets;
      this.beacons = beacons;
      this.markersDirty = true;
    }
    const lockKey = lockPreviewKey(state);
    if (lockKey !== this.lockKey) {
      this.lockKey = lockKey;
      this.locksDirty = true;
    }

    const viewChanged = firstState || mapChanged;
    if (viewChanged) this.setFollowing(true);
    if (viewChanged || (shouldSnap && this.following)) {
      this.centerOnParty();
    } else if (partyMoved && this.following) {
      this.followParty();
    }

    this.isFirstState = false;

    this.updatePartyOverlay();
    this.updatePathOverlay();
    if (this.locksDirty) this.updateLocksOverlay(state);
    this.updatePartyFogOverlay(onPartyMap ? state.partyFog ?? [] : []);
    const markersRebuilt = this.markersDirty;
    if (markersRebuilt) this.updateMarkersOverlay(state);
    const guildRoomsMoved = this.updateGuildRoomsOverlay(state.guildWarRooms ?? [], state.social?.guild?.id);
    this.bosses = state.bosses ?? [];
    const bossesMoved = this.updateBossesOverlay();
    if (markersRebuilt || zoneChanged || partyMoved || guildRoomsMoved || bossesMoved) this.refreshZoneLabels();
    this.updateFlagsOverlay();
    this.updateBattleVisualClass();
    if (this.tooltipEl.style.display !== 'none') this.updateHover();
    if (this.fogDirty || viewChanged || this.terrainDirty) this.requestRender();
  }

  rebuildFromCache(): void {
    this.baker.forgetFailedArt();
    this.grid = this.buildGridFromCache(false);
    this.scenery.worldChanged();
    this.refreshZoneLabels();
    this.requestRender();
  }

  /** Asks again for scenery that couldn't be fetched, now that there is a connection. */
  retryScenery(): void {
    this.scenery.retry();
    this.baker.retrySheet();
  }

  /** What a click on this room would report; null for rooms that can't be entered. */
  getTileInfo(col: number, row: number): TileClickInfo | null {
    const tile = this.grid.getTile(offsetToCube({ col, row }));
    if (!tile?.isTraversable) return null;

    const def = this.worldTileDefs.get(`${col},${row}`);
    const isUnlocked = this.worldCache.isUnlocked(col, row);
    const isSameZone = tile.zone === this.currentZone;
    const playersHere = isSameZone
      ? this.lastOtherPlayers
        .filter(p => p.col === col && p.row === row)
        .map(p => ({ username: p.username, className: p.className, guildTag: guildTagOf(this.lastSocial, p.username), partyId: p.partyId, dungeonName: p.dungeonName, wantsParty: wantsPartyOf(this.lastSocial, p.username), mentor: mentorOf(this.lastSocial, p.username), look: rosterLookOf(this.lastSocial, p.username) }))
      : [];
    const mainStory = this.beaconsByRoom.get(`${col},${row}`);
    const partyFog = this.partyFogRooms.has(`${col},${row}`);

    return {
      mapId: this.gridMapId,
      tileId: def?.id ?? null,
      col,
      row,
      tileType: this.worldCache.getTileTypeDef(tile.type)?.name ?? tile.type,
      zoneName: def?.zoneName ?? def?.zone ?? tile.zone,
      roomName: isUnlocked ? def?.name ?? '' : 'Unexplored Room',
      zoneId: tile.zone,
      isTraversable: tile.isTraversable,
      isUnlocked,
      isSameZone,
      isCurrentTile: col === this.playerCol && row === this.playerRow,
      playersHere,
      partyMemberUsernames: this.partyMemberUsernames,
      dungeonId: def?.dungeonId,
      ...(mainStory ? { mainStory } : {}),
      ...(partyFog ? { partyFog } : {}),
    };
  }

  /** Over the party's marker: emotes only come from the room the party is in. */
  showEmote(username: string, emote: EmoteDefinition, own: boolean): void {
    if (this.paused) return;
    showEmoteBubble(this.emotesEl, username, emote, { named: true, most: MAX_EMOTE_BUBBLES });
    if (own) playEmoteMotion(this.partyInnerEl, emote.motion);
  }

  /** Players outside the viewer's party in this room, by the same rules as the map flags. */
  countOthersAt(col: number, row: number): number {
    return this.othersByTile.get(`${col},${row}`)?.count ?? 0;
  }

  destroy(): void {
    this.destroyed = true;
    this.scenery.destroy();
    this.baker.stop();
    this.cancelFrames();
    if (this.artPatchTimer !== null) clearTimeout(this.artPatchTimer);
    if (this.artUploadTimer !== null) clearTimeout(this.artUploadTimer);

    window.removeEventListener('resize', this.resizeHandler);
    window.removeEventListener('mousemove', this.windowMouseMove);
    window.removeEventListener('mouseup', this.windowMouseUp);
    this.resizeObserver?.disconnect();
    this.edgeAvoidObserver?.disconnect();

    this.terrainTexture?.dispose();
    this.coastTexture?.dispose();
    this.fogTexture?.dispose();
    this.parchmentTexture?.dispose();
    this.terrainMaterial.dispose();
    this.coastMaterial.dispose();
    this.fogMaterial.dispose();
    this.parchmentMaterial.dispose();
    this.renderer.dispose();

    this.canvas.remove();
    this.overlay.remove();
    this.edgeEl.remove();
    this.tooltipEl.remove();
  }

  pause(): void {
    this.paused = true;
    this.cancelFrames();
    this.finishCameraAnim();
  }

  resume(): void {
    if (this.destroyed) return;
    this.paused = false;
    this.handleResize();
    this.retryScenery();
    if (this.baker.isBaking) this.scheduleBakeSlice();
    if (this.baker.hasPendingArt) this.scheduleArtPatch();
    if (this.artUploadPending) this.queueTerrainUpload();
    this.updateZoneLabels();
    this.requestRender();
  }

  recenterOnPlayer(): void {
    this.setFollowing(true);
    if (!this.partyRendered) return;
    const px = cubeToPixel(offsetToCube({ col: this.partyTargetCol, row: this.partyTargetRow }));
    this.animateCamera(px.x, px.y, this.camAnim?.targetZoom ?? this.zoom, FOLLOW_TWEEN_MS);
  }

  /** Pans to a room and leaves the camera there, even if the party walks on. */
  focusOn(col: number, row: number): void {
    this.setFollowing(false);
    const px = cubeToPixel(offsetToCube({ col, row }));
    this.animateCamera(px.x, px.y, this.zoom, FOLLOW_TWEEN_MS);
  }

  /** Pans to a room, zooming out as far as it takes to show the party too. When both can't fit, only the room is shown. */
  focusWithParty(col: number, row: number, insets: { right: number; bottom: number }): void {
    const width = this.canvasCssWidth() - insets.right - 2 * FIT_MARGIN_PX;
    const height = this.canvasCssHeight() - insets.bottom - 2 * FIT_MARGIN_PX;
    const room = cubeToPixel(offsetToCube({ col, row }));
    const party = cubeToPixel(offsetToCube({ col: this.partyTargetCol, row: this.partyTargetRow }));
    const fit = Math.min(
      width / (Math.abs(room.x - party.x) + 2 * HEX_SIZE),
      height / (Math.abs(room.y - party.y) + 2 * HEX_SIZE),
    );
    if (!this.partyRendered || fit < MIN_ZOOM) {
      this.focusOn(col, row);
      return;
    }
    this.setFollowing(false);
    const zoom = Math.min(this.camAnim?.targetZoom ?? this.zoom, fit);
    const x = (room.x + party.x + insets.right / zoom) / 2;
    const y = (room.y + party.y + insets.bottom / zoom) / 2;
    this.animateCamera(x, y, zoom, FOLLOW_TWEEN_MS, false);
  }

  /** Nudges the camera just enough that a room clears the panel docked at the right or bottom. */
  revealRoom(col: number, row: number, insets: { right: number; bottom: number }): void {
    const cw = this.canvasCssWidth();
    const ch = this.canvasCssHeight();
    if (cw <= 0 || ch <= 0) return;
    const p = cubeToPixel(offsetToCube({ col, row }));
    const { targetX: x, targetY: y, targetZoom: zoom } = this.camAnim ?? { targetX: this.camWorldX, targetY: this.camWorldY, targetZoom: this.zoom };
    const margin = HEX_SIZE * zoom + 8;
    const sx = cw / 2 + (p.x - x) * zoom;
    const sy = ch / 2 + (p.y - y) * zoom;
    const dx = revealNudge(sx, cw - insets.right, margin);
    const dy = revealNudge(sy, ch - insets.bottom, margin);
    if (dx === 0 && dy === 0) return;
    this.animateCamera(x + dx / zoom, y + dy / zoom, zoom, SPRING_DURATION);
  }


  private buildGridFromCache(mapChanged: boolean): HexGrid {
    const grid = new HexGrid();
    this.gridMapId = this.worldCache.getCurrentMapId();
    this.worldTileDefs.clear();

    for (const tileDef of this.worldCache.getTiles()) {
      const coord = offsetToCube({ col: tileDef.col, row: tileDef.row });
      const tileTypeDef = this.worldCache.getTileTypeDef(tileDef.type);
      const tile = new HexTile(coord, tileDef.type, tileDef.zone, tileDef.id, tileDef.requiredItemId, tileTypeDef, tileDef.entryRequirements);
      grid.addTile(tile);
      this.worldTileDefs.set(`${tileDef.col},${tileDef.row}`, tileDef);
    }

    const { rooms, landmarks } = bakeRoomsOf(grid, this.gridMapId, {
      icon: type => this.worldCache.getTileTypeDef(type)?.icon,
      roomId: (col, row) => this.worldTileDefs.get(`${col},${row}`)?.id,
    });
    this.baker.setRooms(rooms, landmarks, room => this.worldCache.isUnlocked(room.col, room.row), mapChanged,
      lookBookOf(type => this.worldCache.getTileTypeDef(type)));
    if (mapChanged) this.terrainReady = false;
    this.terrainDirty = true;
    this.coastDirty = true;
    this.fogDirty = true;
    this.markersDirty = true;
    this.locksDirty = true;

    return grid;
  }

  /** A door to another part of the same map moves the party further than a step. */
  private partyJumped(party: { col: number; row: number }): boolean {
    if (!this.partyRendered) return false;
    const from = offsetToCube({ col: this.partyTargetCol, row: this.partyTargetRow });
    return cubeDistance(from, offsetToCube({ col: party.col, row: party.row })) > 1;
  }

  private centerOnParty(): void {
    if (!this.partyRendered) return;
    const px = cubeToPixel(offsetToCube({ col: this.partyTargetCol, row: this.partyTargetRow }));
    this.camWorldX = px.x;
    this.camWorldY = px.y;
    this.camAnim = null;
    this.endGesture();
    this.requestRender();
  }

  private partyLeftFollowFrame(): boolean {
    const cw = this.canvasCssWidth();
    const ch = this.canvasCssHeight();
    if (cw <= 0 || ch <= 0 || !this.partyRendered) return false;
    const px = cubeToPixel(offsetToCube({ col: this.partyTargetCol, row: this.partyTargetRow }));
    const sx = cw / 2 + (px.x - this.camWorldX) * this.zoom;
    const sy = ch / 2 + (px.y - this.camWorldY) * this.zoom;
    return outsideFollowFrame(sx, sy, cw, ch);
  }

  /** One tween, and only when the party has left the inner frame. */
  private followParty(): void {
    // The map must hold still under a finger, and while a second tap on a selected room may follow.
    if (this.isDragging || this.isPinching || this.roomSelected) return;
    if (!this.partyLeftFollowFrame()) return;
    const px = cubeToPixel(offsetToCube({ col: this.partyTargetCol, row: this.partyTargetRow }));
    this.animateCamera(px.x, px.y, this.zoom, FOLLOW_TWEEN_MS);
  }

  private setFollowing(following: boolean): void {
    if (this.following === following) return;
    this.following = following;
    this.onFollowChangeFn?.(following);
  }

  private defaultZoom(): number {
    const shortSide = Math.min(window.innerWidth, window.innerHeight);
    return shortSide < PHONE_SHORT_SIDE_PX ? PHONE_DEFAULT_ZOOM : DESKTOP_DEFAULT_ZOOM;
  }

  private getMapBounds(): { minX: number; minY: number; maxX: number; maxY: number } {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const tile of this.grid.getAllTiles()) {
      if (tile.type === 'void') continue;
      const p = tile.pixelPosition;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    return { minX: minX - HEX_SIZE, minY: minY - HEX_SIZE, maxX: maxX + HEX_SIZE, maxY: maxY + HEX_SIZE };
  }

  /** Camera limits that keep two rooms' width of map on screen, so the land can't be scrolled away. */
  private getCamBounds(): { minX: number; maxX: number; minY: number; maxY: number } {
    const b = this.getMapBounds();
    const z = this.zoom;
    const cw = this.canvasCssWidth();
    const ch = this.canvasCssHeight();
    const halfW = cw / 2 / z;
    const halfH = ch / 2 / z;
    const tilePx = HEX_SIZE * 2;
    const minX = b.minX + tilePx - halfW;
    const maxX = b.maxX - tilePx + halfW;
    const minY = b.minY + tilePx - halfH;
    const maxY = b.maxY - tilePx + halfH;
    return { minX, maxX, minY, maxY };
  }

  private clampCamWithOverdrag(): void {
    const b = this.getCamBounds();
    const overW = (this.canvasCssWidth() / this.zoom) * OVERDRAG_FACTOR;
    const overH = (this.canvasCssHeight() / this.zoom) * OVERDRAG_FACTOR;

    const loX = Math.min(b.minX, b.maxX) - overW;
    const hiX = Math.max(b.minX, b.maxX) + overW;
    if (this.camWorldX < loX) this.camWorldX = loX;
    else if (this.camWorldX > hiX) this.camWorldX = hiX;

    const loY = Math.min(b.minY, b.maxY) - overH;
    const hiY = Math.max(b.minY, b.maxY) + overH;
    if (this.camWorldY < loY) this.camWorldY = loY;
    else if (this.camWorldY > hiY) this.camWorldY = hiY;
  }

  private springBackIfNeeded(): void {
    const b = this.getCamBounds();
    const lo = Math.min(b.minX, b.maxX);
    const hi = Math.max(b.minX, b.maxX);
    const loY = Math.min(b.minY, b.maxY);
    const hiY = Math.max(b.minY, b.maxY);

    const clampedX = Math.max(lo, Math.min(hi, this.camWorldX));
    const clampedY = Math.max(loY, Math.min(hiY, this.camWorldY));

    if (Math.abs(clampedX - this.camWorldX) > 0.5 || Math.abs(clampedY - this.camWorldY) > 0.5) {
      this.animateCamera(clampedX, clampedY, this.zoom, SPRING_DURATION);
    } else {
      this.camWorldX = clampedX;
      this.camWorldY = clampedY;
    }
  }

  private animateCamera(targetX: number, targetY: number, targetZoom: number, duration: number, savesZoom = true): void {
    if (this.destroyed) return;
    if (reducedMotion() || this.paused || this.canvasCssWidth() <= 0) {
      this.camWorldX = targetX;
      this.camWorldY = targetY;
      this.zoom = targetZoom;
      this.camAnim = null;
      this.endGesture();
      this.settleZoom();
      this.requestRender();
      return;
    }
    this.beginGesture();
    this.camAnim = {
      startX: this.camWorldX,
      startY: this.camWorldY,
      startZoom: this.zoom,
      targetX,
      targetY,
      targetZoom,
      startTime: performance.now(),
      duration,
      savesZoom,
    };
    this.ensureAnimLoop();
  }

  /** Holds the camera where it was last drawn, so that a press hits what the player is looking at. */
  private stopCameraAnim(): void {
    if (!this.camAnim) return;
    if (this.camAnim.savesZoom && this.camAnim.startZoom !== this.camAnim.targetZoom) this.persistZoom(this.zoom);
    this.camAnim = null;
    this.endGesture();
    this.settleZoom();
    this.requestRender();
  }

  private finishCameraAnim(): void {
    if (!this.camAnim) return;
    this.camWorldX = this.camAnim.targetX;
    this.camWorldY = this.camAnim.targetY;
    this.zoom = this.camAnim.targetZoom;
    this.camAnim = null;
    this.endGesture();
    this.settleZoom();
  }

  private zoomAt(newZoom: number, screenCssX: number, screenCssY: number): void {
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, newZoom));
    if (z === (this.camAnim?.targetZoom ?? this.zoom)) return;
    const cw = this.canvasCssWidth();
    const ch = this.canvasCssHeight();
    const worldX = this.camWorldX + (screenCssX - cw / 2) / this.zoom;
    const worldY = this.camWorldY + (screenCssY - ch / 2) / this.zoom;
    const targetX = worldX - (screenCssX - cw / 2) / z;
    const targetY = worldY - (screenCssY - ch / 2) / z;
    this.persistZoom(z);
    this.animateCamera(targetX, targetY, z, ZOOM_TWEEN_MS);
  }

  private persistZoom(zoom: number): void {
    try { localStorage.setItem(ZOOM_STORAGE_KEY, String(zoom)); } catch { /* ignore */ }
  }

  private loadPersistedZoom(): number | null {
    try {
      const raw = localStorage.getItem(ZOOM_STORAGE_KEY);
      if (raw === null) return null;
      const z = parseFloat(raw);
      if (!Number.isFinite(z)) return null;
      return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
    } catch { return null; }
  }


  private canvasCssWidth(): number {
    return this.container.clientWidth;
  }

  private canvasCssHeight(): number {
    return this.container.clientHeight;
  }

  private handleResize(): void {
    const w = this.canvasCssWidth();
    const h = this.canvasCssHeight();
    if (w <= 0 || h <= 0) return;
    if (w === this.sizedWidth && h === this.sizedHeight) return;
    const firstSize = this.sizedWidth === 0;
    this.sizedWidth = w;
    this.sizedHeight = h;

    this.renderer.setSize(w, h, false);
    this.camera.left = -w / 2;
    this.camera.right = w / 2;
    this.camera.top = h / 2;
    this.camera.bottom = -h / 2;
    this.camera.updateProjectionMatrix();

    if (!this.zoomInitialized) {
      this.zoomInitialized = true;
      this.zoom = this.loadPersistedZoom() ?? this.defaultZoom();
      this.settleZoom();
    }

    if (this.terrainReady || this.baker.isBaking) this.requestViewArt();
    this.measureEdgeAvoid();
    // setSize cleared the canvas: a deferred draw would paint one empty frame first.
    if (firstSize || this.paused) this.requestRender();
    else this.render();
  }


  private attachInput(): void {
    this.canvas.addEventListener('mousedown', e => {
      this.pointerActive = true;
      this.onPointerDown(e.clientX, e.clientY);
    });
    this.canvas.addEventListener('mousemove', e => {
      if (!this.pointerActive) this.onPointerMove(e.clientX, e.clientY);
    });
    this.canvas.addEventListener('mouseleave', () => {
      this.hoverCol = null;
      this.hoverRow = null;
      this.hideTooltip();
      this.updateHoverOverlay();
    });
    window.addEventListener('mousemove', this.windowMouseMove);
    window.addEventListener('mouseup', this.windowMouseUp);

    this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const now = performance.now();
      const freshTurn = now - this.lastWheelAt > NEW_WHEEL_GESTURE_MS;
      this.lastWheelAt = now;
      if (freshTurn && e.deltaY > 0 && !this.camAnim && this.zoom <= MIN_ZOOM) {
        this.onZoomPastEnd?.();
        return;
      }
      const target = this.nextZoomStep(this.camAnim?.targetZoom ?? this.zoom, e.deltaY > 0 ? -1 : 1);
      this.zoomAt(target, cx, cy);
    }, { passive: false });

    this.canvas.addEventListener('touchstart', e => {
      if (e.touches.length === 1) {
        const t = e.touches[0];
        this.onPointerDown(t.clientX, t.clientY);
        this.lastTouch = { x: t.clientX, y: t.clientY };
      } else if (e.touches.length === 2) {
        if (isPageZoomed()) this.endTouch(false);
        else this.beginPinch(e);
      }
    }, { passive: false });

    this.canvas.addEventListener('touchmove', e => {
      if (e.touches.length > 1 && !this.isPinching && isPageZoomed()) return;
      e.preventDefault();
      if (e.touches.length === 2 && this.isPinching) {
        this.updatePinch(e);
      } else if (e.touches.length === 1 && this.lastTouch) {
        const t = e.touches[0];
        this.onPointerMove(t.clientX, t.clientY);
        this.lastTouch = { x: t.clientX, y: t.clientY };
      }
    }, { passive: false });

    this.canvas.addEventListener('touchend', e => {
      e.preventDefault();
      if (e.touches.length === 0) {
        this.endTouch(true);
      } else if (e.touches.length === 1 && this.isPinching) {
        this.endPinch();
        const t = e.touches[0];
        this.lastTouch = { x: t.clientX, y: t.clientY };
        this.dragStartClientX = t.clientX;
        this.dragStartClientY = t.clientY;
        this.dragStartCamX = this.camWorldX;
        this.dragStartCamY = this.camWorldY;
        this.isDragging = true;
        this.dragDistance = 0;
      }
    });

    this.canvas.addEventListener('touchcancel', () => this.endTouch(false));
  }

  private endTouch(allowTap: boolean): void {
    if (this.isPinching) this.endPinch();
    if (this.lastTouch) {
      if (allowTap && !this.pinchedThisTouch) {
        this.onPointerUp(this.lastTouch.x, this.lastTouch.y);
      } else {
        this.isDragging = false;
        this.endGesture();
        this.springBackIfNeeded();
      }
    }
    this.lastTouch = null;
    this.pinchedThisTouch = false;
  }

  private endPinch(): void {
    this.isPinching = false;
    this.persistZoom(this.zoom);
    this.endGesture();
    this.settleZoom();
    if (this.following && this.partyLeftFollowFrame()) this.setFollowing(false);
    if (this.pinchedPastEnd) this.onZoomPastEnd?.();
    this.pinchedPastEnd = false;
  }

  private beginPinch(e: TouchEvent): void {
    if (e.touches.length < 2) return;
    const a = e.touches[0];
    const b = e.touches[1];
    this.pinchStartDistance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    this.pinchStartZoom = this.zoom;
    const rect = this.canvas.getBoundingClientRect();
    this.pinchStartCenterX = (a.clientX + b.clientX) / 2 - rect.left;
    this.pinchStartCenterY = (a.clientY + b.clientY) / 2 - rect.top;
    this.pinchStartCamX = this.camWorldX;
    this.pinchStartCamY = this.camWorldY;
    this.isPinching = true;
    this.pinchedPastEnd = false;
    this.pinchedThisTouch = true;
    this.isDragging = false;
    this.camAnim = null;
    this.beginGesture();
  }

  private updatePinch(e: TouchEvent): void {
    if (e.touches.length < 2) return;
    const a = e.touches[0];
    const b = e.touches[1];
    const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (this.pinchStartDistance <= 0) return;
    const ratio = dist / this.pinchStartDistance;
    this.pinchedPastEnd = this.pinchStartZoom <= PAST_END_FROM && ratio < PAST_END_RATIO;
    const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.pinchStartZoom * ratio));
    const cw = this.canvasCssWidth();
    const ch = this.canvasCssHeight();
    const worldX = this.pinchStartCamX + (this.pinchStartCenterX - cw / 2) / this.pinchStartZoom;
    const worldY = this.pinchStartCamY + (this.pinchStartCenterY - ch / 2) / this.pinchStartZoom;
    this.zoom = newZoom;
    this.camWorldX = worldX - (this.pinchStartCenterX - cw / 2) / newZoom;
    this.camWorldY = worldY - (this.pinchStartCenterY - ch / 2) / newZoom;
    this.requestRender();
  }

  private onPointerDown(clientX: number, clientY: number): void {
    this.stopCameraAnim();
    this.isDragging = true;
    this.dragStartClientX = clientX;
    this.dragStartClientY = clientY;
    this.dragStartCamX = this.camWorldX;
    this.dragStartCamY = this.camWorldY;
    this.dragDistance = 0;
  }

  private onPointerMove(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    this.mousePixelX = clientX - rect.left;
    this.mousePixelY = clientY - rect.top;

    if (this.isDragging) {
      const dxClient = clientX - this.dragStartClientX;
      const dyClient = clientY - this.dragStartClientY;
      this.dragDistance = Math.max(this.dragDistance, Math.abs(dxClient) + Math.abs(dyClient));
      if (this.dragDistance > DRAG_THRESHOLD) {
        this.setFollowing(false);
        this.beginGesture();
      }
      this.camWorldX = this.dragStartCamX - dxClient / this.zoom;
      this.camWorldY = this.dragStartCamY - dyClient / this.zoom;
      this.clampCamWithOverdrag();
      this.requestRender();
    } else {
      this.updateHover();
    }
  }

  private onPointerUp(clientX: number, clientY: number): void {
    const wasDragging = this.dragDistance > DRAG_THRESHOLD;
    this.isDragging = false;
    this.endGesture();
    this.springBackIfNeeded();

    if (!wasDragging) {
      this.handleClick(clientX, clientY);
    }
  }

  private beginGesture(): void {
    if (this.overlay.style.willChange !== 'transform') this.overlay.style.willChange = 'transform';
  }

  /** Lets the browser re-rasterize overlay text at the settled zoom, so it isn't left blurry. */
  private endGesture(): void {
    if (this.camAnim || this.isPinching) return;
    if (this.overlay.style.willChange) this.overlay.style.willChange = '';
    if (!this.isDragging && (this.terrainReady || this.baker.isBaking)) this.requestViewArt();
  }

  private requestViewArt(): void {
    this.baker.requestArt({
      x: this.camWorldX,
      y: this.camWorldY,
      halfW: this.canvasCssWidth() / 2 / this.zoom + ART_VIEW_MARGIN,
      halfH: this.canvasCssHeight() / 2 / this.zoom + ART_VIEW_MARGIN,
    });
  }

  private get gestureActive(): boolean {
    return this.isPinching || this.camAnim !== null || (this.isDragging && this.dragDistance > DRAG_THRESHOLD);
  }

  /** Convert a CSS-pixel point on the canvas to a world-coord point. */
  private screenToWorld(px: number, py: number): { x: number; y: number } {
    const cw = this.canvasCssWidth();
    const ch = this.canvasCssHeight();
    return {
      x: this.camWorldX + (px - cw / 2) / this.zoom,
      y: this.camWorldY + (py - ch / 2) / this.zoom,
    };
  }

  private getTileAtScreenPx(px: number, py: number): HexTile | null {
    const w = this.screenToWorld(px, py);
    const cube = pixelToCube({ x: w.x, y: w.y });
    return this.grid.getTile(cube) ?? null;
  }

  private updateHover(): void {
    const tile = this.getTileAtScreenPx(this.mousePixelX, this.mousePixelY);
    if (!tile) {
      this.hoverCol = null;
      this.hoverRow = null;
      this.hideTooltip();
      this.updateHoverOverlay();
      return;
    }
    const off = cubeToOffset(tile.coord);
    this.hoverCol = off.col;
    this.hoverRow = off.row;
    this.showTooltip(tile);
    this.updateHoverOverlay();
  }

  private showTooltip(tile: HexTile): void {
    if (!tile.isTraversable) {
      this.hideTooltip();
      return;
    }
    const lines = this.tooltipLines(tile);
    const key = lines.join('\n');
    if (key !== this.tooltipKey) {
      this.tooltipKey = key;
      this.tooltipEl.replaceChildren(...lines.map((text, i) => {
        const line = document.createElement('div');
        if (i === 0) line.className = 'canvas-map-tooltip-title';
        line.textContent = text;
        return line;
      }));
    }
    this.tooltipEl.style.display = 'block';
    this.positionTooltip();
  }

  /** Room name, then what the room offers and how many others stand there — counts only, never names. */
  private tooltipLines(tile: HexTile): string[] {
    const off = cubeToOffset(tile.coord);
    const key = `${off.col},${off.row}`;
    const def = this.worldTileDefs.get(key);
    const zoneName = def?.zoneName ?? def?.zone ?? tile.zone;
    const lockLine = this.lockedRooms.has(key) ? [`${ROOM_ICONS.lock} ${LOCKED_DETAIL}`] : [];
    const partyFogLine = this.partyFogRooms.has(key) ? [`${PARTY_FOG_ICON} ${PARTY_FOG_DETAIL}`] : [];
    const mainLines = (this.beaconsByRoom.get(key) ?? []).map(title => `${MAIN_STORY_ICON} ${title}`);
    if (!this.worldCache.isUnlocked(off.col, off.row)) return [`${zoneName}: Unexplored Room`, ...lockLine, ...mainLines];

    const questLines = [...mainLines, ...(this.questTargetsByRoom.get(key) ?? []).map(name => `${QUEST_TARGET_ICON} ${name}`)];
    const lines = [`${zoneName}: ${def?.name || 'Unexplored Room'}`, ...lockLine, ...partyFogLine];
    const boss = this.bossesByRoom.get(key);
    if (boss) lines.push(bossLine(boss));
    const guildLine = this.guildRoomLines.get(key)?.tooltip;
    if (guildLine) lines.push(guildLine);
    for (const action of this.roomActions.get(key) ?? []) {
      const detail = action.locked ? LOCKED_DETAIL : action.detail;
      lines.push(`${action.icon} ${action.name}${detail ? ` · ${detail}` : ''}`);
    }
    const met = def ? this.monsterLookup?.(def) : null;
    if (met) lines.push(`${MONSTERS_ICON} ${metMonstersText(met, TOOLTIP_MONSTERS)}`);
    lines.push(...questLines);
    const others = this.countOthersAt(off.col, off.row);
    if (others > 0) lines.push(`${ROOM_ICONS.players} ${others} ${others === 1 ? 'player' : 'players'} here`);
    return lines;
  }

  private positionTooltip(): void {
    const w = this.tooltipEl.offsetWidth;
    const h = this.tooltipEl.offsetHeight;
    const right = this.mousePixelX + 12;
    const left = right + w + TOOLTIP_MARGIN > this.canvasCssWidth() ? this.mousePixelX - 12 - w : right;
    const above = this.mousePixelY - 8 - h;
    const top = above < TOOLTIP_MARGIN ? this.mousePixelY + 20 : above;
    const maxTop = this.canvasCssHeight() - h - TOOLTIP_MARGIN;
    this.tooltipEl.style.left = `${Math.max(TOOLTIP_MARGIN, left)}px`;
    this.tooltipEl.style.top = `${Math.max(TOOLTIP_MARGIN, Math.min(top, maxTop))}px`;
  }

  private hideTooltip(): void {
    this.tooltipEl.style.display = 'none';
  }

  private handleClick(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const tile = this.getTileAtScreenPx(clientX - rect.left, clientY - rect.top);
    const offset = tile ? cubeToOffset(tile.coord) : null;
    const info = offset ? this.getTileInfo(offset.col, offset.row) : null;
    if (!offset || !info) {
      this.onBackgroundClickFn?.(!!tile && tile.type !== 'void');
      return;
    }

    this.onTileClickFn?.(info);
  }

  /** Returns whether the party changed rooms. */
  private applyPartyState(party: ServerPartyState, snap: boolean): boolean {
    if (!this.partyRendered) {
      this.partyTargetCol = party.col;
      this.partyTargetRow = party.row;
      this.partyRendered = true;
      this.partyEl.dataset.snap = '1';
      return true;
    }
    const posChanged = party.col !== this.partyTargetCol || party.row !== this.partyTargetRow;
    if (snap) this.partyEl.dataset.snap = '1';
    if (!posChanged) return false;
    this.partyTargetCol = party.col;
    this.partyTargetRow = party.row;
    if (!snap) this.partyEl.dataset.snap = '0';
    return true;
  }

  private updatePartyToken(state: ServerStateMessage): void {
    const className = state.character?.className;
    const face = className
      ? `<span class="three-map-party-icon">${classIconHtml(className)}</span>`
        + renderTrackedImg(artworkUrl('class', className), { className: 'three-map-party-art', alt: '' })
      : `<span class="three-map-party-initials">${escapeHtml(placeholderInitials(state.username ?? ''))}</span>`;
    setHtml(this.partyInnerEl, `<span class="three-map-party-face">${face}</span>`);
  }


  private requestRender(): void {
    if (this.destroyed) return;
    if (this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      if (this.destroyed) return;
      this.render();
    });
  }

  private ensureAnimLoop(): void {
    if (this.destroyed || this.animRafId !== null) return;
    const tick = () => {
      this.animRafId = null;
      if (this.destroyed || !this.camAnim) return;
      const anim = this.camAnim;
      const t = Math.min(1, (performance.now() - anim.startTime) / anim.duration);
      const e = easeOutCubic(t);
      this.camWorldX = anim.startX + (anim.targetX - anim.startX) * e;
      this.camWorldY = anim.startY + (anim.targetY - anim.startY) * e;
      this.zoom = anim.startZoom + (anim.targetZoom - anim.startZoom) * e;
      if (t >= 1) {
        this.camAnim = null;
        this.endGesture();
        this.settleZoom();
        if (this.following && this.partyLeftFollowFrame()) this.setFollowing(false);
      }
      this.render();
      if (t < 1) this.animRafId = requestAnimationFrame(tick);
    };
    this.animRafId = requestAnimationFrame(tick);
  }

  private cancelFrames(): void {
    if (this.animRafId !== null) cancelAnimationFrame(this.animRafId);
    this.animRafId = null;
    if (this.bakeRafId !== null) cancelAnimationFrame(this.bakeRafId);
    this.bakeRafId = null;
  }

  private render(): void {
    if (this.destroyed) return;
    const cw = this.canvasCssWidth();
    const ch = this.canvasCssHeight();
    if (cw <= 0 || ch <= 0) return;

    if (this.terrainDirty) this.startTerrainBake();
    if (this.coastDirty) this.uploadCoast();
    if (this.fogDirty && this.terrainReady) this.uploadFog();
    this.updateParchmentMesh();

    this.camera.position.x = this.camWorldX;
    this.camera.position.y = -this.camWorldY;
    this.camera.zoom = this.zoom;
    this.camera.updateProjectionMatrix();

    if (this.parchmentMesh) {
      this.parchmentMesh.position.x = this.camWorldX * (1 - PARCHMENT_PARALLAX);
      this.parchmentMesh.position.y = -this.camWorldY * (1 - PARCHMENT_PARALLAX);
    }

    this.renderer.render(this.scene, this.camera);

    this.updateOverlayTransform();
    this.updateHoverOverlay();
  }

  private startTerrainBake(): void {
    this.terrainDirty = false;
    if (!this.terrainReady) {
      if (this.terrainMesh) this.terrainMesh.visible = false;
      if (this.fogMesh) this.fogMesh.visible = false;
    }
    const maxTexture = this.renderer.capabilities?.maxTextureSize ?? FALLBACK_MAX_TEXTURE;
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const begun = this.baker.beginTerrain(maxTexture, dpr);
    this.requestViewArt();
    if (!begun) {
      delete this.container.dataset.charting;
      return;
    }
    if (!this.terrainReady) this.container.dataset.charting = '1';
    this.scheduleBakeSlice();
  }

  private scheduleBakeSlice(): void {
    if (this.bakeRafId !== null || this.destroyed || this.paused) return;
    this.bakeRafId = requestAnimationFrame(() => {
      this.bakeRafId = null;
      if (!this.destroyed) this.runBakeSlice();
    });
  }

  private runBakeSlice(): void {
    if (this.baker.isBaking) {
      if (!this.baker.stepTerrain(BAKE_BUDGET_MS)) {
        this.scheduleBakeSlice();
        return;
      }
      this.uploadTerrain();
      this.terrainReady = true;
      this.fogDirty = true;
      delete this.container.dataset.charting;
      if (this.terrainMesh) this.terrainMesh.visible = true;
      this.requestRender();
      if (this.baker.hasPendingArt) this.scheduleArtPatch();
      return;
    }
    if (!this.baker.hasPendingArt) return;
    const done = this.baker.stepArt(BAKE_BUDGET_MS);
    this.queueTerrainUpload();
    if (!done) this.scheduleBakeSlice();
  }

  /** Paints arrived art into the retained canvas, never while the map is moving. Uploading it is a separate, rarer step. */
  private scheduleArtPatch(): void {
    if (this.artPatchTimer !== null || this.destroyed) return;
    this.artPatchTimer = setTimeout(() => {
      this.artPatchTimer = null;
      if (this.destroyed || this.paused || !this.baker.hasPendingArt) return;
      if (this.gestureActive || this.baker.isBaking || this.bakeRafId !== null) {
        this.scheduleArtPatch();
      } else if (this.baker.shouldRebakeForArt()) {
        this.terrainDirty = true;
        this.requestRender();
      } else {
        this.scheduleBakeSlice();
      }
    }, ART_PATCH_MS);
  }

  private queueTerrainUpload(): void {
    if (this.destroyed) return;
    this.artUploadPending = true;
    const now = performance.now();
    this.artUploadDeadline ??= now + ART_UPLOAD_MAX_WAIT_MS;
    if (this.artUploadTimer !== null) clearTimeout(this.artUploadTimer);
    this.artUploadTimer = setTimeout(() => this.flushTerrainUpload(), Math.max(0, Math.min(ART_UPLOAD_QUIET_MS, this.artUploadDeadline - now)));
  }

  private flushTerrainUpload(): void {
    this.artUploadTimer = null;
    if (this.destroyed || this.paused || !this.artUploadPending) return;
    if (this.gestureActive || this.baker.isBaking) {
      this.artUploadTimer = setTimeout(() => this.flushTerrainUpload(), ART_UPLOAD_RETRY_MS);
      return;
    }
    this.uploadTerrain();
    this.requestRender();
  }

  private syncLayerMeshes(): void {
    const b = this.baker.bounds;
    if (!b) return;
    const key = `${b.minX},${b.minY},${b.w},${b.h}`;
    if (key === this.meshBoundsKey && this.terrainMesh && this.fogMesh && this.coastMesh) return;
    this.meshBoundsKey = key;
    const cx = b.minX + b.w / 2;
    const cy = -(b.minY + b.h / 2);
    this.terrainMesh = this.replaceMesh(this.terrainMesh, this.terrainMaterial, b.w, b.h, cx, cy, 2);
    this.fogMesh = this.replaceMesh(this.fogMesh, this.fogMaterial, b.w, b.h, cx, cy, 3);
    this.coastMesh = this.replaceMesh(this.coastMesh, this.coastMaterial, b.w + COAST_PAD * 2, b.h + COAST_PAD * 2, cx, cy - COAST_OFFSET_Y, 1);
    this.fogMesh.visible = this.terrainReady;
    this.terrainMesh.visible = this.terrainReady;
  }

  private replaceMesh(
    existing: THREE.Mesh | null,
    material: THREE.MeshBasicMaterial,
    w: number, h: number, x: number, y: number, z: number,
  ): THREE.Mesh {
    if (existing) {
      this.scene.remove(existing);
      existing.geometry.dispose();
    }
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    return mesh;
  }

  private canvasTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    return texture;
  }

  private uploadTerrain(): void {
    this.artUploadPending = false;
    this.artUploadDeadline = null;
    const canvas = this.baker.terrainCanvas;
    if (!canvas) return;
    this.syncLayerMeshes();
    const size = `${canvas.width}x${canvas.height}`;
    if (this.terrainTexture && size === this.terrainTextureSize) {
      this.terrainTexture.needsUpdate = true;
      return;
    }
    this.terrainTexture?.dispose();
    this.terrainTexture = this.canvasTexture(canvas);
    this.terrainTextureSize = size;
    this.terrainMaterial.map = this.terrainTexture;
    this.terrainMaterial.needsUpdate = true;
  }

  private uploadFog(): void {
    this.fogDirty = false;
    this.baker.bakeFog(this.currentZone, zone => this.worldCache.isZoneUnlocked(zone));
    const canvas = this.baker.fogCanvas;
    if (!canvas) return;
    this.syncLayerMeshes();
    const size = `${canvas.width}x${canvas.height}`;
    if (this.fogTexture && size === this.fogTextureSize) {
      this.fogTexture.needsUpdate = true;
    } else {
      this.fogTexture?.dispose();
      this.fogTexture = this.canvasTexture(canvas);
      this.fogTextureSize = size;
      this.fogMaterial.map = this.fogTexture;
      this.fogMaterial.needsUpdate = true;
    }
    if (this.fogMesh) this.fogMesh.visible = true;
  }

  private uploadCoast(): void {
    this.coastDirty = false;
    this.baker.bakeCoast(this.seaIsFallback);
    const canvas = this.baker.coastCanvas;
    if (!canvas || !this.baker.bounds) return;
    this.syncLayerMeshes();
    this.coastTexture?.dispose();
    this.coastTexture = this.canvasTexture(canvas);
    this.coastMaterial.map = this.coastTexture;
    this.coastMaterial.needsUpdate = true;
  }

  private updateParchmentMesh(): void {
    const b = this.baker.bounds;
    const reach = b ? Math.max(Math.abs(b.minX), Math.abs(b.minX + b.w), Math.abs(b.minY), Math.abs(b.minY + b.h)) : 0;
    const size = Math.max(PARCHMENT_MIN_SIZE, 2 * (reach * PARCHMENT_PARALLAX + PARCHMENT_VIEW_MARGIN));
    if (this.parchmentMesh && size === this.parchmentSize) return;
    this.parchmentSize = size;
    if (this.parchmentMesh) {
      this.scene.remove(this.parchmentMesh);
      this.parchmentMesh.geometry.dispose();
    }
    this.parchmentMesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.parchmentMaterial);
    this.parchmentMesh.position.set(0, 0, 0);
    this.scene.add(this.parchmentMesh);
    this.parchmentTexture?.repeat.set(size / PARCHMENT_TILE_PX, size / PARCHMENT_TILE_PX);
  }


  private addOverlayLayer(className: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = className;
    this.overlay.appendChild(el);
    return el;
  }

  /** The overlay mirrors the camera, so one style write moves every world-positioned child. */
  private updateOverlayTransform(): void {
    const cw = this.canvasCssWidth();
    const ch = this.canvasCssHeight();
    this.overlay.style.transform =
      `translate(${cw / 2}px, ${ch / 2}px) scale(${this.zoom}) translate(${-this.camWorldX}px, ${-this.camWorldY}px)`;
    this.partyEl.style.setProperty('--party-scale', String(1 / this.zoom));
    const lod = lodForZoom(this.zoom);
    if (lod !== this.lod) {
      this.lod = lod;
      this.overlay.dataset.lod = lod;
    }
    this.updateEdgeArrow(cw, ch);
  }

  /** Pins the arrow to the edge nearest the tracked room while that room is off screen. Takes the map's size so it reads no layout. */
  private updateEdgeArrow(cw: number, ch: number): void {
    const spot = this.trackedSpot;
    const view = { left: 0, top: 0, right: cw - this.edgeInsets.right, bottom: ch - this.edgeInsets.bottom };
    const point = spot && { x: cw / 2 + (spot.x - this.camWorldX) * this.zoom, y: ch / 2 + (spot.y - this.camWorldY) * this.zoom };
    const placement = point ? edgeArrowPlacement(point, view, EDGE_ARROW_INSET, this.edgeAvoid) : null;
    const key = placement ? `${placement.x.toFixed(1)},${placement.y.toFixed(1)},${placement.angleDeg.toFixed(1)}` : '';
    if (key === this.edgeArrowKey) return;
    this.edgeArrowKey = key;
    this.edgeArrowEl.hidden = !placement;
    if (!placement) return;
    this.edgeArrowEl.style.transform = `translate(${placement.x}px, ${placement.y}px)`;
    this.edgeArrowEl.style.setProperty('--edge-arrow-angle', `${placement.angleDeg}deg`);
  }

  /** Only when the controls change size or the sheet moves them, never per frame: it reads layout. */
  private measureEdgeAvoid(): void {
    if (this.edgeAvoidEls.length === 0) return;
    const origin = this.container.getBoundingClientRect();
    this.edgeAvoid = [];
    for (const el of this.edgeAvoidEls) {
      const box = el.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) continue;
      this.edgeAvoid.push({ left: box.left - origin.left, top: box.top - origin.top, right: box.right - origin.left, bottom: box.bottom - origin.top });
    }
  }

  private remeasureEdgeArrow(): void {
    this.measureEdgeAvoid();
    this.updateEdgeArrow(this.sizedWidth, this.sizedHeight);
  }

  /** Inherited through the whole overlay, so written once a zoom settles rather than every frame. */
  private settleZoom(): void {
    const zoom = String(this.zoom);
    if (zoom === this.settledZoom) return;
    this.settledZoom = zoom;
    this.overlay.style.setProperty('--map-zoom', zoom);
    this.refreshZoneLabels();
  }

  /** Whether a label centred on this world point would run under the party token, at the current zoom. */
  private nearPartyToken(x: number, y: number): boolean {
    if (!this.partyRendered) return false;
    const party = cubeToPixel(offsetToCube({ col: this.partyTargetCol, row: this.partyTargetRow }));
    return Math.abs(x - party.x) * this.zoom < LABEL_CLEAR_X_PX && Math.abs(y - party.y) * this.zoom < LABEL_CLEAR_Y_PX;
  }

  private refreshZoneLabels(): void {
    const explored = [];
    for (const room of this.baker.rooms) {
      if (!room.traversable || !this.worldCache.isUnlocked(room.col, room.row)) continue;
      const key = `${room.col},${room.row}`;
      const def = this.worldTileDefs.get(key);
      const busy = this.roomActions.has(key) || this.lockedRooms.has(key) || this.guildRoomLines.has(key) || this.bossesByRoom.has(key) || this.nearPartyToken(room.x, room.y);
      explored.push({ zone: room.zone, zoneName: def?.zoneName ?? def?.zone ?? room.zone, x: room.x, y: room.y, busy });
    }
    this.zoneAnchors = zoneLabelAnchors(explored);
    this.updateZoneLabels();
  }

  /** Where each room's markers and guild tag draw, in world units: their CSS scales them up when zoomed far out. */
  private labelObstacles(textSize: number): LabelObstacle[] {
    const far = lodForZoom(this.zoom) === 'far';
    const grow = Math.min(MARKER_MAX_GROW, Math.max(1, MARKER_GROW_ZOOM / this.zoom));
    const markers = this.markerSpots.map(({ x, y, icons }) => ({
      x,
      y,
      halfW: (far ? MARKER_PIP_HALF : icons * MARKER_ICON_HALF_W + MARKER_PAD_HALF_W) * grow,
      halfH: (far ? MARKER_PIP_HALF : MARKER_HALF_H) * grow,
    }));
    if (far) return markers;
    const tags = this.guildTagSpots.map(({ x, y, chars }) => ({
      x,
      y,
      halfW: (chars * GUILD_TAG_CHAR_HALF_W * textSize + GUILD_TAG_PAD_HALF_W) * grow,
      halfH: GUILD_TAG_HALF_H * textSize * grow,
    }));
    return [...markers, ...tags];
  }

  private updateZoneLabels(): void {
    const textSize = textScale();
    const html = pickZoneLabels(this.zoneAnchors, this.zoom / textSize, this.currentZone, this.labelObstacles(textSize)).map(anchor => {
      const current = anchor.zone === this.currentZone ? ' data-current="1"' : '';
      return `<div class="three-map-zone-label"${current} style="left:${anchor.x}px;top:${anchor.y}px">${escapeHtml(anchor.name)}</div>`;
    });
    setHtml(this.labelsEl, html.join(''));
  }

  private updatePartyOverlay(): void {
    if (!this.partyRendered) {
      this.partyEl.style.display = 'none';
      return;
    }
    const px = cubeToPixel(offsetToCube({ col: this.partyTargetCol, row: this.partyTargetRow }));
    this.partyEl.style.display = '';
    this.partyEl.style.transform = `translate(${px.x}px, ${px.y}px)`;
    if (this.partyEl.dataset.snap === '1') {
      requestAnimationFrame(() => { this.partyEl.dataset.snap = '0'; });
    }
  }

  private updateBattleVisualClass(): void {
    this.partyEl.dataset.visual = this.currentBattleVisual;
  }

  private updateHoverOverlay(): void {
    if (this.hoverCol === null || this.hoverRow === null) {
      this.hoverEl.style.display = 'none';
      return;
    }
    const tile = this.grid.getTile(offsetToCube({ col: this.hoverCol, row: this.hoverRow }));
    if (!tile) {
      this.hoverEl.style.display = 'none';
      return;
    }
    const p = tile.pixelPosition;
    this.hoverEl.style.display = '';
    this.hoverEl.style.left = `${p.x}px`;
    this.hoverEl.style.top = `${p.y}px`;
    this.hoverEl.dataset.traversable = tile.isTraversable ? '1' : '0';
  }

  private updatePathOverlay(): void {
    if (this.serverPath.length === 0) {
      setHtml(this.pathEl, '');
      return;
    }
    const points = [{ col: this.partyTargetCol, row: this.partyTargetRow }, ...this.serverPath]
      .map(step => cubeToPixel(offsetToCube(step)));
    const line = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const dest = points[points.length - 1];
    const door = this.pathEndsAtDoor;
    const pinCentre = door
      ? `<text class="three-map-path-door" x="12" y="15.5" text-anchor="middle">${ROOM_ICONS.travel}</text>`
      : '<circle cx="12" cy="11" r="3.6" fill="#060918"/>';
    setHtml(this.pathEl,
      `<svg class="three-map-route" width="1" height="1" aria-hidden="true">`
      + `<polyline class="three-map-route-under" points="${line}"/><polyline class="three-map-route-line" points="${line}"/></svg>`
      + `<div class="three-map-path-dest"${door ? ' data-door="1"' : ''} style="left:${dest.x}px;top:${dest.y}px">`
      + '<svg viewBox="0 0 24 32" width="24" height="32" aria-hidden="true">'
      + `<path d="M12 31C12 31 22 18.5 22 11A10 10 0 0 0 2 11C2 18.5 12 31 12 31Z" fill="${door ? '#7fd8ff' : '#ffcb3d'}" stroke="#060918" stroke-width="2"/>`
      + `${pinCentre}</svg></div>`);
  }

  private groupOtherPlayers(): Map<string, TileOccupancy> {
    const groups = new Map<string, TileOccupancy>();
    if (!this.currentZone) return groups;

    const partySet = new Set(this.partyMemberUsernames);
    for (const other of this.lastOtherPlayers) {
      if (other.zone !== this.currentZone) continue;
      if (partySet.has(other.username)) continue;
      const key = `${other.col},${other.row}`;
      const existing = groups.get(key);
      if (existing) {
        existing.count++;
        if (other.inDungeon) existing.inDungeon = true;
      } else {
        groups.set(key, { col: other.col, row: other.row, count: 1, inDungeon: !!other.inDungeon });
      }
    }
    return groups;
  }

  private updateFlagsOverlay(): void {
    const html: string[] = [];
    for (const [key, group] of this.othersByTile) {
      const p = cubeToPixel(offsetToCube({ col: group.col, row: group.row }));
      const isOwnTile = group.col === this.playerCol && group.row === this.playerRow;
      const badgePos = `left:${p.x + HEX_SIZE * 0.35}px;top:${p.y - HEX_SIZE * 0.5}px`;
      if (isOwnTile) {
        html.push(`<div class="three-map-badge" style="${badgePos}">+${group.count}</div>`);
      } else {
        const flagColor = `hsl(${this.hashHue(key)}, 70%, 55%)`;
        html.push(
          `<div class="three-map-flag" style="left:${p.x}px;top:${p.y - HEX_SIZE * 0.3}px">
            <svg viewBox="0 0 24 32" width="24" height="32">
              <line x1="12" y1="2" x2="12" y2="26" stroke="#3a2a1a" stroke-width="1.5" stroke-linecap="round"/>
              <polygon points="12,2 24,7 12,12" fill="${flagColor}" stroke="rgba(0,0,0,0.6)" stroke-width="1"/>
            </svg>
          </div>`,
        );
        if (group.count > 1) {
          html.push(`<div class="three-map-badge" style="${badgePos}">×${group.count}</div>`);
        }
      }
      if (group.inDungeon) {
        html.push(
          `<div class="three-map-dungeon-key" title="A party is in the dungeon" style="left:${p.x - HEX_SIZE * 0.5}px;top:${p.y - HEX_SIZE * 0.45}px">${ROOM_ICONS.dungeon}</div>`,
        );
      }
    }
    setHtml(this.flagsEl, html.join(''));
  }

  private updateMarkersOverlay(state: ServerStateMessage): void {
    this.markersDirty = false;
    this.roomActions.clear();
    this.markerSpots = [];
    const markers = document.createDocumentFragment();
    for (const [key, def] of this.worldTileDefs) {
      if (!this.worldCache.isUnlocked(def.col, def.row)) continue;
      const actions = this.markerActions(key, def, state);
      if (actions.length === 0) continue;
      this.roomActions.set(key, actions);
      const marked = actions.filter(action => !action.fromType);
      if (marked.length > 0) markers.appendChild(this.buildMarker(def.col, def.row, marked));
    }
    this.markersEl.replaceChildren(markers);
    this.updateQuestTargetsOverlay();
  }

  /** The padlock stands in for what a locked room holds; only its exits still show. */
  private markerActions(key: string, def: WorldTileDefinition, state: ServerStateMessage): RoomAction[] {
    const actions = getRoomActions(def, this.worldCache, this.questMarks);
    const checks = this.lockChecks;
    const withLocks = checks ? lockTravel(actions, def, link => checks.travel(link, state)) : actions;
    return this.lockedRooms.has(key) ? withLocks.filter(action => action.kind === 'travel') : withLocks;
  }

  /** One padlock per walkable room the checks refuse, in zones the player knows. Rebuilt only when `locksDirty`. */
  private updateLocksOverlay(state: ServerStateMessage): void {
    this.locksDirty = false;
    this.markersDirty = true;
    this.lockedRooms.clear();
    const padlocks = document.createDocumentFragment();
    const checks = this.lockChecks;
    if (checks) {
      for (const tile of this.grid.getAllTiles()) {
        if (!tile.isTraversable || !this.worldCache.isZoneUnlocked(tile.zone)) continue;
        if (!checks.room(tile, state)) continue;
        const { col, row } = cubeToOffset(tile.coord);
        this.lockedRooms.add(`${col},${row}`);
        padlocks.appendChild(this.buildPadlock(tile));
      }
    }
    this.locksEl.replaceChildren(padlocks);
  }

  /** One crosshatched shape over every room only some of the party has explored. See docs/architecture/client.md → Party fog. */
  private updatePartyFogOverlay(ids: readonly string[]): void {
    if (sameRoomIds(ids, this.partyFogIds) && this.partyFogGrid === this.grid) return;
    this.partyFogIds = ids;
    this.partyFogGrid = this.grid;
    this.partyFogRooms.clear();
    const centres: PixelCoord[] = [];
    for (const id of ids) {
      const def = this.worldCache.getTileByGuid(id);
      if (!def || def.mapId !== this.gridMapId) continue;
      this.partyFogRooms.add(`${def.col},${def.row}`);
      centres.push(cubeToPixel(offsetToCube(def)));
    }
    setHtml(this.partyFogEl, centres.length === 0 ? '' : partyFogSvg(partyFogPath(centres)));
  }

  /** The holder's tag on each guild room the viewer has found. True when it was rebuilt. */
  private updateGuildRoomsOverlay(marks: readonly GuildWarRoomMark[], ownGuildId: string | undefined): boolean {
    const key = JSON.stringify([marks, ownGuildId]);
    if (key === this.guildRoomsKey && this.guildRoomsGrid === this.grid) return false;
    this.guildRoomsKey = key;
    this.guildRoomsGrid = this.grid;
    this.guildRoomLines.clear();
    this.guildTagSpots = [];
    const layer = document.createDocumentFragment();
    for (const mark of marks) {
      const def = this.worldCache.getTileByGuid(mark.roomId);
      if (!def || def.mapId !== this.gridMapId) continue;
      const holder = ownerText(mark, ownGuildId);
      const attack = mark.contested ? contestedText(mark) : '';
      this.guildRoomLines.set(`${def.col},${def.row}`, {
        tooltip: `${GUILD_ROOM_ICON} ${holder}${attack && ` · ${CONTESTED_ICON} ${attack}`}`,
        spoken: `${holder}${attack && `. ${attack}`}`,
      });
      layer.appendChild(this.buildGuildRoom(mark, cubeToPixel(offsetToCube(def)), ownGuildId));
    }
    this.guildRoomsEl.replaceChildren(layer);
    return true;
  }

  /** Follows the clock between pushes: nothing is sent when an announced boss rises. */
  refreshBosses(): void {
    if (this.updateBossesOverlay()) this.refreshZoneLabels();
  }

  /** A badge and outline on each found room with a timed boss. True when they were rebuilt. */
  private updateBossesOverlay(): boolean {
    const now = Date.now();
    const marks = currentBosses({ bosses: [...this.bosses] }, now).map(boss => ({ boss, look: boss.paid ? 'paid' : isBossUp(boss, now) ? 'up' : 'coming' }));
    const key = JSON.stringify(marks);
    if (key === this.bossesKey && this.bossesGrid === this.grid) return false;
    this.bossesKey = key;
    this.bossesGrid = this.grid;
    this.bossesByRoom.clear();
    const layer = document.createDocumentFragment();
    for (const { boss, look } of marks) {
      const def = this.worldCache.getTileByGuid(boss.tileId);
      const spot = def && `${def.col},${def.row}`;
      if (!def || !spot || def.mapId !== this.gridMapId || !this.worldCache.isUnlocked(def.col, def.row) || this.bossesByRoom.has(spot)) continue;
      this.bossesByRoom.set(spot, boss);
      const p = cubeToPixel(offsetToCube(def));
      const el = document.createElement('div');
      el.className = 'three-map-boss';
      el.dataset.look = look;
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
      el.innerHTML = `${hexOutlineSvg(look === 'coming' ? ' stroke-dasharray="8 6"' : '')}<span class="three-map-boss-icon">${escapeHtml(bossIcon(boss))}</span>`;
      layer.appendChild(el);
    }
    this.bossesEl.replaceChildren(layer);
    return true;
  }

  private spokenBoss(key: string): string | undefined {
    const boss = this.bossesByRoom.get(key);
    return boss && `${boss.name}, ${bossStateText(boss)}`;
  }

  private buildGuildRoom({ owner, contested }: GuildWarRoomMark, p: PixelCoord, ownGuildId: string | undefined): HTMLElement {
    const el = document.createElement('div');
    el.className = 'three-map-guild-room';
    el.dataset.holder = !owner ? 'none' : owner.guildId === ownGuildId ? 'own' : 'other';
    el.dataset.contested = contested ? '1' : '0';
    el.style.left = `${p.x}px`;
    el.style.top = `${p.y}px`;
    const text = `${contested ? `${CONTESTED_ICON} ` : ''}${owner?.tag ?? GUILD_ROOM_ICON}`;
    this.guildTagSpots.push({ x: p.x, y: p.y - GUILD_TAG_RISE, chars: text.length });
    el.innerHTML = `${contested ? hexOutlineSvg() : ''}<span class="three-map-guild-tag">${escapeHtml(text)}</span>`;
    return el;
  }

  private buildPadlock(tile: HexTile): HTMLElement {
    const p = tile.pixelPosition;
    const el = document.createElement('div');
    el.className = 'three-map-lock';
    el.style.left = `${p.x}px`;
    el.style.top = `${p.y}px`;
    el.textContent = ROOM_ICONS.lock;
    return el;
  }

  /** Gold for main-story rooms on this map, fog or not; a dashed outline for explored rooms only side quests send the party to. */
  private updateQuestTargetsOverlay(): void {
    this.questTargetsByRoom.clear();
    this.beaconsByRoom.clear();
    const outlines = document.createDocumentFragment();
    const mapId = this.gridMapId;
    for (const [tileId, titles] of this.beacons) {
      const def = this.worldCache.getTileByGuid(tileId);
      if (!def || def.mapId !== mapId) continue;
      this.beaconsByRoom.set(`${def.col},${def.row}`, titles);
      outlines.appendChild(this.buildQuestBeacon(def.col, def.row));
    }
    for (const [tileId, target] of this.questTargets) {
      const def = this.worldCache.getTileByGuid(tileId);
      if (!def || def.mapId !== mapId || !this.worldCache.isUnlocked(def.col, def.row)) continue;
      const key = `${def.col},${def.row}`;
      const beacon = this.beaconsByRoom.get(key);
      const sideNames = target.names.filter(name => !beacon?.includes(name));
      if (sideNames.length > 0) this.questTargetsByRoom.set(key, sideNames);
      if (!beacon) outlines.appendChild(this.buildQuestTarget(def.col, def.row));
    }
    this.questTargetsEl.replaceChildren(outlines);
  }

  private buildQuestBeacon(col: number, row: number): HTMLElement {
    const p = cubeToPixel(offsetToCube({ col, row }));
    const el = document.createElement('div');
    el.className = 'three-map-quest-beacon';
    el.style.left = `${p.x}px`;
    el.style.top = `${p.y}px`;
    el.innerHTML = hexOutlineSvg() + `<span class="three-map-quest-beacon-star">${MAIN_STORY_ICON}</span>`;
    return el;
  }

  private buildQuestTarget(col: number, row: number): HTMLElement {
    const p = cubeToPixel(offsetToCube({ col, row }));
    const el = document.createElement('div');
    el.className = 'three-map-quest-target';
    el.style.left = `${p.x}px`;
    el.style.top = `${p.y}px`;
    el.innerHTML = hexOutlineSvg(' stroke-dasharray="8 6"');
    return el;
  }

  private buildMarker(col: number, row: number, actions: RoomAction[]): HTMLElement {
    const p = cubeToPixel(offsetToCube({ col, row }));
    const marker = document.createElement('div');
    marker.className = 'three-map-marker';
    marker.style.left = `${p.x}px`;
    marker.style.top = `${p.y + HEX_SIZE * 0.55}px`;

    const { shown, more: left } = compactActions(actions);
    this.markerSpots.push({ x: p.x, y: p.y + HEX_SIZE * 0.55, icons: shown.length + (left > 0 ? 1 : 0) });
    for (const action of shown) {
      const icon = document.createElement('span');
      icon.className = ['three-map-marker-icon', questPipClass(action), action.locked ? 'travel-lock-pip' : ''].filter(Boolean).join(' ');
      icon.textContent = action.icon;
      marker.appendChild(icon);
    }
    if (left > 0) {
      const more = document.createElement('span');
      more.className = 'three-map-marker-more';
      more.textContent = `+${left}`;
      marker.appendChild(more);
    }
    return marker;
  }

  private hashHue(s: string): number {
    let h = 0;
    for (let i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) >>> 0;
    }
    return h % 360;
  }

  /** Per-map sea art wins; a load superseded by another map switch is dropped. */
  private loadParchment(mapId: string): void {
    if (this.parchmentMapId === mapId) return;
    this.parchmentMapId = mapId;
    const loader = new THREE.TextureLoader();
    const url = artworkUrl('parchment', mapId);
    const onLoaded = (tex: THREE.Texture, isFallback: boolean) => {
      if (this.parchmentMapId !== mapId) { tex.dispose(); return; }
      this.seaIsFallback = isFallback;
      this.coastDirty = true;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.repeat.set(this.parchmentSize / PARCHMENT_TILE_PX, this.parchmentSize / PARCHMENT_TILE_PX);
      this.parchmentTexture?.dispose();
      this.parchmentTexture = tex;
      this.parchmentMaterial.map = tex;
      // A leftover base colour would tint the texture.
      this.parchmentMaterial.color.setHex(0xffffff);
      this.parchmentMaterial.needsUpdate = true;
      this.requestRender();
    };
    loader.load(
      url,
      tex => onLoaded(tex, false),
      undefined,
      () => onLoaded(new THREE.CanvasTexture(createSeaFallbackCanvas()), true),
    );
  }
}
