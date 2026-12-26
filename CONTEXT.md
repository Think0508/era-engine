# era-engine

A text MUD game engine with strict separation between engine, gameplay plugins, and content mods.

## Language

**Entity**:
A game object stored in the core entity system, addressed by type + id. Characters, items, locations, and definitions are all entities of different types. The entity system supports secondary indexing on arbitrary fields for efficient reverse lookups (e.g. all characters at a location).
_Avoid_: Object, record

**Entity type**:
A classification key for entities (e.g. `attribute_def`, `talent_def`, `character`, `location`). The core provides typed storage — `getByType(type, id)` — without knowing any type's semantics. The meaning of each type is consumed by the layer above.
_Avoid_: Category, namespace

**Attribute definition**:
Metadata describing a single game attribute, parsed from `definitions/attributes.toml`. Fields: type (number/string/boolean), default, category (grouping key), compute (optional script path), display (boolean, controls whether it appears in the generic character status viewer), display_group (category label in the viewer, used for clustering related attributes in Status/Parameter/Look sections), daily_reset (optional boolean, Parameter-specific — when true the attribute resets to its default value when the player wakes up via the `game:wake_up` event). Stored in the attribute-registry (not entity-system). The concrete attribute vocabulary used by mods (体力/气力/好感度/射精欲/宝珠 etc.) is the **era baseline** — a sanctioned part of the engine core shared by every era-like mod (ADR-0013); the engine's `entity-utils.ts` ATTR table is the single reference for plugin code to access them.
_Avoid_: Property, field, entity-system storage, treating daily_reset as a plugin-only concept

**Attribute binding**:
The mapping from a plugin's generic attribute name (e.g. `hp`) to the mod's concrete attribute (e.g. `气血`), declared in `bindings.toml`. Required bindings block mod loading if missing OR if the bound attribute's type doesn't match the plugin's declared type (load-time error with file + line + expected vs actual type). Optional bindings only emit a warning for missing or type-mismatched cases, and the plugin must handle the unbound case gracefully. At startup, the engine auto-generates a Binding Handbook listing each enabled plugin's required and optional attributes with type and description — the mod author's reference for writing bindings.toml.
_Avoid_: Attribute mapping, attribute alias, hardcoded docs, silent type mismatch

**Condition path**:
A dotted path expression used in TOML `condition` fields (e.g. `player.气血 < 30`, `game.time.hour >= 18`). Paths are registered as patterns rather than expanded per-entity — `character.{角色ID}.{属性名}` covers all characters without enumerating each one. The condition dictionary validates the attribute name's existence at mod load time; runtime value resolution reads directly from the entity system, bypassing the binding layer. Array contains uses dot-path syntax: `location.tags.has_gather` resolves `location.tags` (an array), then checks if `has_gather` is in the array, returning true/false. Arrays of objects match on the `id` field: `character.{id}.status.中毒` checks if any status effect has `id == "中毒"` (returns boolean); `character.{id}.status.中毒.stack` finds the matching element and returns its `stack` value.
_Avoid_: contains operator, ... syntax, function calls in conditions

**Developer handbook**:
An auto-generated reference set, rebuilt at startup, covering every registry in the engine: condition handbook (condition paths), binding handbook (required/optional attribute bindings), effect handbook (registered effect types with params and source), event handbook (all available events with payload and source), command handbook (registered commands with ID/label/modes/source), mode handbook (all registered mode IDs), attribute handbook (all attribute definitions with display flag). Handbooks are used internally for validation (a TOML reference to an unknown effect/event/command produces a load-time error).
_Avoid_: In-game handbook browser, runtime handbook UI

**Active mod**:
The single mod selected by `era-engine.config.toml`'s `active_mod` field, or chosen from the mod selection screen at startup. Only one mod runs at a time; switching requires restart. The mod's `meta.toml` also declares `player_character` (the fixed entity ID of the character the player controls — used by character creation to create the player entity) and optionally `starting_location` (where the player begins after character creation).
_Avoid_: Current mod, enabled mod, dynamic player ID

**Status**:
A character's persistent or semi-persistent status display bar. The default status bars shown in the main UI are 体力 (HP), 气力 (MP/energy), and 精力 (stamina), plus emotion and rationality indicators. Mods extend the status area by declaring attributes with `display = true` in `definitions/attributes.toml`. Status values are not automatically reset each day — reset rules, if any, are defined by the mod or plugin.
_Avoid_: Confusing status with Parameter, hardcoding status bar names in engine code

**Parameter**:
A set of temporary physical and emotional numeric values that reset daily by default (similar to eraTW's Palam system), used for per-interaction calculations such as pleasure, obedience, arousal, and shame. Parameters are declared in `definitions/attributes.toml` with `daily_reset = true` and are displayed in the Parameter panel grouped by `display_group`. The standard set includes 10 pleasure sensations (皮肤/胸部/阴蒂/阴茎/阴道/后穴/尿道/子宫/口喉/心理) and 13 behavioral params (润滑/习得/恭顺/好意/欲情/快乐/先导/屈服/羞耻/苦痛/恐怖/抑郁/反感). Pleasure params use `level_thresholds` for 10-level grading. Parameters are mod-defined — adding a new parameter just means adding it to attributes.toml with `daily_reset = true`. The ParameterSection reads dynamically from attribute definitions at runtime. 尿道 is engine-supported but hidden by default (display=false) — mods opt in by defining its sensitivity abilities (ADR-0004).
_Avoid_: Hardcoding parameter keys in ParameterSection, treating parameters as permanent attributes, using erArk-specific terms like 兽部

**Sex position**:
A sexual intercourse posture, identified by numeric ID 1-12 (with -1 = no position). The position's pleasure coefficient is defined in h-config `[sex_positions]`; when a participant is in a position, V/A/U/W pleasure gains that coefficient (chara_feel_state_adjust:314-325). A character's favorite position (derived from position experience 141-152 ≥ 100) adds +0.5; womb sex (子宫奸) adds +2 to W pleasure. Position is stored on the settled character's `h_state.current_sex_position`.
_Avoid_: Hardcoding position coefficients in engine code, treating position as a global scene state

**Ejaculation desire**:
The accumulated urge to ejaculate (射精欲), built up during H scenes. Every time P-part pleasure is settled, the second-stage settlement adds `100 + int(ejaculation_desire × 0.4)` (erArk ADD_SMALL_P_FEEL — per-character generalization of the fork's player-only behavior, ADR-0006). Additional sources: PL_P effects (being serviced) and explicit eja effects. When desire reaches its cap, ejaculation triggers (ejaculation_check). The field is owned by the h-arousal plugin — other plugins read/write it only through its public API.
_Avoid_: Writing 射精欲 directly from other plugins, player-only accumulation hardcoding, stale formula comments

**Player alias**:
The `player` prefix in condition paths (e.g. `player.气血`) is a fixed alias that resolves to the entity whose ID matches `meta.toml`'s `player_character`. `player.xxx` and `character.{player_character}.xxx` are equivalent — `player` is the concise form. The engine sets up this alias at startup; mods and plugins use `player.xxx` in conditions and `target = "player"` in effects.
_Avoid_: Hardcoding player entity ID in conditions, separate player query API

**Character creation**:
An extended sequence run before the game enters IDLE, fully defined by the mod in TOML. Steps are executed in order and can be: built-in types (dialogue/choose/input/image) provided by the engine, or custom types registered by plugins (e.g. roll_stats, choose_wand). Each step collects data/choices that are applied to the player character entity. The sequence completes when all steps are processed; the game then enters IDLE with the finalized character.
_Avoid_: Hardcoded creation screen, engine-defined character sheet layout, single-path creation

**Initialization sequence**:
The startup process: (1) read config → (2) load mod data (meta → definitions → templates → entity registration → bindings → condition fields) → (3) set player character and starting location → (4) discover all plugins (scan src/plugins/ + mods/[mod]/plugins/) → (5) all plugins onLoad, ordered by extends + data_dependencies → (6) all plugins onEnable in the same order (a failure disables that plugin and reports precisely) → (7) validate mod dependencies (semver) and required attribute bindings → (8) theme load → UI bridge → Pinia stores → Vue mount.
_Avoid_: Checking deps before discovering mod plugins, implicit load order that differs from the docs, onEnable limited to a dependency subtree

**Plugin lifecycle**:
Two-phase initialization. `onLoad` is the declaration phase (declare required attributes, condition fields, event listeners) — it runs after mod data is loaded and before any plugin's `onEnable`. `onEnable` is the activation phase (register APIs, start gameplay logic) — runs after all plugins' `onLoad`, in dependency order.
_Avoid_: Single-phase init, overlapping phases

**Computed attribute**:
An attribute whose value is calculated by a script rather than stored. The compute script is re-executed on every read; the result is never persisted. This guarantees consistency when the mod updates the compute logic.
_Avoid_: Derived attribute, virtual attribute

**Cascading disable**:
When a plugin fails at onEnable, all plugins that depend on it (via extends or dependencies) are also disabled rather than left in a broken state with missing parent APIs.
_Avoid_: Partial failure, silent degradation

**Event chain**:
Handlers listening to an event may emit further events. The event bus detects same-tick cycles (same event → same handler twice) and breaks the chain with an error report rather than infinite-looping. Handlers have priority values (lower number = runs first, default 0). Handlers may be async (return Promises); the bus awaits each handler in priority order before running the next — sequential, not parallel. If a handler throws (sync or async), the error is caught, logged via error-reporter, and does NOT block subsequent handlers. Wildcard subscriptions are supported: `combat:*` matches all events under the `combat` domain. `*` alone matches all events. Slow operations (e.g. LLM calls) should not be event handlers — use a UI rendering pipeline instead.
_Avoid_: Event loop, unbounded chaining, priority-free execution, parallel handler execution, blocking on slow handlers

**Command ID**:
A stable string identifier for a registered command (e.g. `talk`, `move`, `gather_herbs`), declared by the plugin or mod in `plugin.toml`. Command IDs are used for automation, macros, and script references because they remain stable across UI contexts and plugin updates. They are distinct from numeric shortcuts shown in the UI.
_Avoid_: Referring to commands only by display number in scripts, unstable numeric command references

**Numeric shortcut**:
A temporary number displayed next to a command label in the command bar (e.g. `交谈 [12]`), assigned dynamically at render time based on the currently visible commands. Numeric shortcuts enable keyboard and on-screen numpad input. They are not guaranteed to be stable across mode switches, filter changes, or plugin updates; automation uses Command IDs instead.
_Avoid_: Treating numeric shortcuts as persistent identifiers, expecting the same command to keep the same number in all contexts

**Display group**:
A grouping key on attribute definitions (`display_group` field in `attributes.toml`) that clusters related attributes in the UI. Used by Status, Parameter, and Look sections. Groups can be folded (nested CollapsibleSection with `foldKey='{section}-{group}'`). Group titles can be toggled on/off in options (default off — flat display, but folding still works by group). Groups are ordered by first appearance in attributes.toml.
_Avoid_: Hardcoded groups, group ordering by separate config, display_group as UI-only concept without data backing

**Display mode**:
A global UI setting controlling how new narrative log entries appear: `'scroll'` (default, era-style — new content appends to bottom, auto-scroll) or `'clear'` (clear log then show new content). Stored in ui-store (localStorage). Mods can override via `ctx.api.call('engine', 'setDisplayMode', mode)`. Individual log entries are unaware of DisplayMode — the NarrativeLog component applies the strategy uniformly.
_Avoid_: Per-entry display mode, hardcoded scroll-only

**Equipment slot**:
A body-part slot defined in `definitions/equipment.toml` (e.g. weapon, wrist, accessory). Each slot has id, name, and category. Character entities store current equipment in an `equipment` field mapping slot id to item id. Equipment is now only for non-clothing gear (weapons, armor, test fixtures) — clothing was moved to the clothing-system. Equipment can carry real numeric significance (attack/defense bonuses) read by combat and status systems.
_Avoid_: Using equipment for clothing, cosmetic-only equipment, engine-hardcoded slot names

**Clothing style**:
A read-only garment template in `clothing-styles/*.toml`, owned by clothing-system. Fields: category (underwear/outer/coat/socks/shoes/decoration + top/bottom/full variants), gender restriction, allowed materials, rated 正经值 (seriousness) and 色情值 (eroticism), base overall transparency and silhouette, tags, and a cover table mapping body regions to coverage/transparency/silhouette/layer overrides.
_Avoid_: Per-instance style values, style as an item stack, hardcoding style ids in engine code

**Clothing part**:
A concrete garment instance created from a clothing style, owned by clothing-system's runtime registry. Carries only per-instance deltas: material, thickness, fit, durability, wetness, layer and wear order. Its effective transparency/silhouette/eroticism are derived from style + part + tuning on demand, never persisted.
_Avoid_: Storing the style's values on the part, treating a part as a body item, per-character ad-hoc garment fields

**Body region**:
A visual body zone defined in `clothing-regions.toml` (chest, vulva, thigh…), used for coverage/exposure/silhouette. Regions declare whether they compute exposure and/or silhouette, a summary weight, and optionally map to h-core body part keys via `h_parts`. Parent links are display-only; covering a parent does not cover its children.
_Avoid_: Reusing h-core body parts as clothing regions, auto-inheriting parent coverage, silhouette on regions that don't need it

**Layer**:
A numeric 0–100 ordering of worn clothing from innermost to outermost (decoration default 0, socks 10, underwear 20, outer 50, coat 80, shoes 90; decorations may pick any value). Combined with wear order as a stable tiebreaker. Layer drives multi-layer visibility and silhouette composition per region.
_Avoid_: Slot order as implicit layer, boolean “is outer”, per-region ad-hoc ordering

**Outfit summary**:
Derived whole-character clothing values (never persisted): visible seriousness, true eroticism (including hidden layers), visible eroticism, and the two contrast values (serious outside vs lewd true/visible). Exposed through the `clothing` API and condition proxy domain.
_Avoid_: Storing summaries on the character, summing without weights, using only the outermost part for true values

**Parameter scale**:
A data-defined mapping from a continuous 0–100 (or 0–1) garment parameter to display tiers, owned by clothing-system's `clothing-scales.toml`. Two kinds: `ordered` (quality/state axis with explicit min/max brackets, e.g. durability) and `centered` (neutral descriptive axis with a center, symmetric distances and independent low/high label lists, e.g. thickness/fit). Tiers are derived on read, never persisted; logic uses stable bracket ids or side/band, never the display label.
_Avoid_: Storing the tier, quantizing the value, equal-width bands for quality axes, asymmetric hand-tuned bands for neutral axes

**Command system**:
Hybrid interaction model with two-level visibility control. Mode level (coarse): commands are tagged with one or more `modes` (e.g. `exploration`, `combat`, `h_scene`, `dialogue`). When the game enters a mode, only commands tagged for that mode appear in the command bar. Condition level (fine): each command has a per-command `condition` expression checked against game state and selected character. Both levels are extensible — plugins register new modes and new commands. Commands can also be favorited (fixed to top), recently used highlighted, and filtered by text search. The command bar groups by source (location/character/global) with collapsible sections. Commands are declared in plugin.toml `[ui]` section as `location_commands` / `character_commands` / `main_menu` arrays. Each command has: `id` (stable string), `label`, `modes` (required), `condition` (optional), `priority` (optional, default 0), `effects` (array — for data-driven commands) or `handler` (JS script path — for complex commands). Grouping (location/character/global) affects UI display only, not condition scope. The `...` tag-check syntax is replaced by dot-path: `location.tags.has_gather == true`.
_Avoid_: Single flat command list, hardcoded mode switching, mode-only without per-command conditions, commands without effects, ... syntax

**Execution state**:
The game alternates between IDLE and EXECUTING. IDLE: the player can browse NPCs, check menus, and pick an action from the command bar. EXECUTING: an action is running (movement, dialogue, combat turn, item use) — the command bar becomes hidden, the full-screen text layout activates, and output streams to the narrative log. When execution finishes, control returns to IDLE. EXECUTING does NOT nest — the current execution must finish or abort before a new one begins. Modes are a higher-level concept: combat spans multiple execution cycles but remains in `combat` mode so the command bar always shows combat actions during IDLE sub-states.
_Avoid_: Always-visible command bar, mode confusion with execution state, dialogue as a special case, nested EXECUTING

**Mode stack**:
Modes are managed as a stack. Entering a mode pushes it; exiting pops it. Example: exploration → (talk) → dialogue → (dialogue ends) → exploration. Or: exploration → (fight) → combat → (talk during combat) → dialogue → (dialogue ends) → combat → (combat ends) → exploration. When a mode is interrupted (e.g. dialogue interrupted by combat), the interrupted mode is ABORTED, not paused — it does not resume after the interrupting mode exits. Mode transitions are triggered by: (a) effects (`{type = "enter_mode", params = {mode = "dialogue"}}`), (b) plugin API calls (`ctx.api.call('engine', 'enterMode', id)` / `exitMode()`). The system that enters a mode is responsible for calling exitMode when done.
_Avoid_: Paused/resumed modes, unbounded mode stack, mode without owner

**Full-screen text layout**:
A layout activated during the EXECUTING state. Shows only the narrative log (no NPC bar, no command bar, no location panel). When execution completes and the game returns to IDLE, the appropriate mode-specific layout is restored. Layout switching is driven by two factors: (state × mode), plus the user's theme choice. Exploration mode in IDLE → exploration layout. Combat mode in IDLE → combat layout (combatant status + log + combat commands). Any mode in EXECUTING → full-screen text layout.
_Avoid_: Always-visible game UI, hardcoded show/hide toggles per element, layout tied to state only (misses mode)

**Save slots**:
Unlimited manual save slots + autosave. Autosave triggers on key events (entering new location, before combat, after significant state changes) — only during IDLE, never mid-EXECUTING. Saves use Dexie.js in IndexedDB with per-mod namespace isolation. Entity types are classified as saveable or non-saveable at the engine level (not per-entity): characters, quests, and game state are always saved (even if originally loaded from TOML); locations and definitions are never saved (always reloaded from TOML). On load, saveable types are restored from save; non-saveable types are re-read from TOML.
_Avoid_: Fixed save slots, no autosave, per-entity save/don't-save decisions, autosave during EXECUTING

**Time cost**:
The duration of a game action, measured in minutes. Base time is defined per action (move: exit's time_cost, skill: skill's time_cost). Modifiers apply as `final = (base + sum(additive)) * product(multiplicative)` — additive modifiers (e.g. fatigue +15) stack via sum, multiplicative modifiers (e.g. martial arts ×0.5) stack via product. All modifiers are applied additively first, then multiplicatively.
_Avoid_: Flat time, unstacked modifiers

**UI slot refresh**:
All UI slot conditions are re-evaluated on every game state change (responsive refresh). No per-slot event subscription mapping needed. With under a dozen core slots and trivial conditions, the computational cost is negligible.
_Avoid_: Selective refresh, manual refresh

**Character load consistency**:
Save-authoritative model. All characters (named/roster/NPC) are fully serialized on save and fully restored from save on load. Templates provide initial values only for NEW game starts (or when a character is first encountered). On subsequent loads, the save file is the single source of truth. Migration scripts handle format changes when the mod version changes.
_Avoid_: Template re-reading, partial save, diff-based overlay

**Frame tick**:
Core provides a single `registerTick(handler, priority)` interface wrapping `requestAnimationFrame`. Each handler self-regulates its duration against a budget. A centralized budget scheduler can be added later when multiple consumers emerge.
_Avoid_: Centralized scheduler (premature), unmonitored handlers

**Place**:
A concrete location node declared in `maps/places/*.toml` (`id`, `name`, `type`, optional `tags` default `[]`, optional `parent`, optional `access_condition`). A place can be a character's `current_location` and is the only valid endpoint for edges. `parent` expresses containment only (place or region parent, any depth) and never creates passable travel.
_Avoid_: Parent-derived exits, region as current_location, automatic bidirectional parent movement

**Region**:
An organization/grouping node declared in `maps/regions/*.toml` (`id`, `name`, optional `type`/`tags`/`parent`, required `default_entry`). A region cannot be a `current_location` or an edge endpoint; targeting a region in navigation resolves to its `default_entry`, a place whose `parent` chain belongs to that region.
_Avoid_: Region as passable node, region without a belonging default entry, implicit teleport to a formal top-level place

**Edge**:
An explicit directed passage declared in `maps/edges/*.toml` with a globally unique stable `id`, `from`/`to` places, non-negative integer `time_cost` (omitted = `move_config.edge_default_time_cost`, default 10), optional traveler-evaluated `condition`, and optional `blocked_message`. `bidirectional = true` expands at load into `<id>:forward` and `<id>:reverse`; ID collisions after expansion are load errors. All passable travel comes from explicit edges; parallel edges (e.g. gate vs secret passage) have distinct IDs.
_Avoid_: Parent as passage, unchecked auto reverse edges, negative/float time costs, ID collisions silently overwritten

**Map navigation**:
A pure query (`planRoute` on the `map` API) over the single compiled `MapCatalog` + `NavigationGraph` owned by `map-system` via `definition-registry`: definition loaders parse/validate without mutating `mod`, and there is no `mod.locations` projection. Deterministic Dijkstra uses a binary heap with priority `(cost, nodeId, pathRank)`, `pathRank` comparing each leg's `(toPlaceId, edgeId)` lexicographically; supports directed, parallel, cycle and zero-cost edges and rejects negative costs. Navigation conditions are evaluated per traveler with scopes `traveler.*`, `origin.*`, `destination.*`, `game.time.*` (minute/hour/day/month/year), and explicit `player.*` (always the player only); each edge traversal checks the edge `condition` and the destination place's `access_condition`. Failure returns a structured reason and, for `no_route`, obstacles deduplicated by `edgeId + condition` and sorted by `edgeId` then `condition`, each carrying the edge's `blocked_message` as `message` when declared.
_Avoid_: Evaluating navigation conditions against only the player, mutating catalog/graph at query time, non-deterministic tie breaks, reusing `parent` as graph topology, temporary legacy projections or compatibility layers

**Abstract travel**:
The only persistent movement state is `character.current_location: string | null` plus `character.travel: TravelState | null = { id, origin, destination, route: edgeId[], startedAt, arriveAt }`. Both fields are owned by `map-system`; `src/plugins/map-system/travel.ts` is the sole production write point (others call `map.startTravel` / `teleport` / `cancelTravel` / `placeActor` / `leaveWorld` / `movePlayer`, or `setTestLocation` in tests). While traveling `current_location === null` and the character occupies no location; `route` is the frozen `edgeId` sequence from `planRoute` at departure, with no intermediate node or leg index. Arrival is settled idempotently at time boundaries (`game:hour_changed` / `game:time_advanced`, priority -1000); overdue travels settle with `occurredAt = arriveAt`. Restore keeps unexpired travel, settles expired travel before `game:load`, repairs invalid travel/location via origin → best home → mod starting location, and cancels legacy `move_path` moves once.
_Avoid_: Storing current location and travel in different systems, writing `current_location`/`travel` outside `travel.ts`, intermediate-node positions, parent-derived routes, legacy `mod.locations` / `mod.graph` projections

**Presence**:
A structured read of an actor's location state via `map.getPresence(actorId)`: `offline` (no location/travel), `traveling` (`current_location: null`, travel record), `present` (location place id), or `unplaced` (neither). Derived UI/`gameContext.location` views return null while traveling/offline/invalid. `placeActor` / `leaveWorld` update presence without time cost; `teleport` changes it with a semantic reason.
_Avoid_: Treating a traveling or offline actor as present at origin/destination, using gameContext.location as authoritative state, ad-hoc position flags

**Map movement event**:
The unified location-change event pair `map:departed` (emitted only when entering abstract travel) and `map:arrived` (emitted on travel arrival `reason: 'eta'`, cancel `method: 'cancel'`, or teleport completion). Payload is fixed `{ actorId, from, to, method: 'travel' | 'teleport' | 'cancel', reason, route?, occurredAt }`. Commit order is state → `character:changed` → `map:*`, dispatched through map-system's outbox so re-entrant writes enqueue without recursive emission. Consumers filter `actorId` / `method` / time-stop explicitly (table in `docs/map-system.md`). Old `location:enter` / `location:leave` / `npc:arrived` events and legacy map APIs are removed.
_Avoid_: Per-consumer location events, emitting events before state commit, recursive re-emission from handlers, relying on player-only filter semantics, keeping removed legacy events

**Effect**:
A composable action unit with uniform structure `{type, params}`. Types are registered by plugins via code (`effectSystem.registerType`). The effect-system plugin provides a core set of generic types in its onLoad: `set_attribute`, `modify_attribute` (both go through the binding system for attributes defined in `attributes.toml`), `set_field` (directly modifies entity fields like abilities/talents/factions/status_effects — does NOT go through bindings), `add_item`, `remove_item`, `advance_time`, `narrative_output`, `enter_mode`, `exit_mode`. Domain-specific types (e.g. `damage`, `teach_kungfu`, `apply_status`, `start_conversation`, `start_quest`, `start_combat`) are registered by the owning plugin. Execution context carries `sourceId`, `targetId`, and optional `extraContext`. Effects within a group execute in order; `depends_on` means "only run if the named effect succeeded." Unknown effect types produce a load-time warning and are silently skipped at runtime (non-blocking). `enter_mode` pushes a mode onto the mode stack and emits `game:mode_changed`; it does not transfer control — the owning system picks up from IDLE by listening for the event.
_Avoid_: Hardcoded effect functions, type-specific execution paths, blocking on missing types, orphaned generic types (no owner), enter_mode as control transfer, using set_attribute for non-attribute fields

**Item**:
An entity of type `item_def` with four mandatory fields: id, name, type, stackable. Each type may define additional fields (e.g. weapons have attack_bonus, consumables have effects). Inventory stores items as `{itemId, count}` pairs with optional `attrs` for per-stack metadata.
_Avoid_: Per-instance identity for all items, flat universal schema

**Talent**:
A character trait defined in `definitions/talents.toml`. Fields: `name`, `description`, `category` (innate/learned), optional `effects` (passive effects when active), optional `condition` (only active when met). Stored on character entity as a map: `talents = { 剑骨 = 1 }`. Accessed in conditions via `character.{id}.talents.{talentId}` (returns 1 if present, false otherwise; levels belong to Ability). Modified via `set_field` effect. No dedicated talent-system plugin — talents are data consumed by other systems (conditions, combat, dialogue).
_Avoid_: Talent as an attribute, talent system plugin (unnecessary for MVP)

**Ability**:
A character skill defined in `definitions/abilities.toml`. Fields: `name`, `description`, `type` (active/passive), `max_level` (0 = levelless ability), `tags` (array of string labels for plugin queries, e.g. `["combat_active", "sword"]`), `battle_effects` (combat effect references — see **Battle effect entry**; active: per-use / passive: always-on), optional `time_cost` (minutes, active only), optional `condition` (usage condition, active only), optional `unlocks` (array of `{at_level, ability, talent?}` for skill-tree progression). Stored on character entity as a map: `abilities = { 华山剑法 = 3 }`. Accessed in conditions via `character.{id}.abilities.{abilityId}` (returns level). Modified via `set_field` effect. Plugins query abilities by tag via `ctx.api.call('engine', 'abilities.getByTag', charId, tag)` returning all matching abilities, or `hasTag` for boolean check. Plugins declare expected tags in `plugin.toml` `required_ability_tags` / `optional_ability_tags`. Tags are free-form strings — the engine provides the mechanism (tags field + query API), plugins provide the semantics (which tags they expect), mods provide the content (which abilities get which tags). Same pattern as location tags.
_Avoid_: Ability as an attribute, ability system plugin (unnecessary for MVP), ability binding (wrong granularity — abilities are one-to-many, not one-to-one), engine-hardcoded tag names, using the generic `effects` field on an ability (that form belongs to effect-system; combat effects live in `battle_effects`)

**Battle effect entry**:
A named combat effect with defaults, shared by many skills. Defined in `definitions/battle-effects.toml` as `[effects."名字"]`; referenced from `abilities[].battle_effects` (and `talents[].battle_effects`, passive abilities) as `{ effect = "名字", 参数… }`. The reference may only override a fixed **parameter whitelist** (`chance`/`value`/`growth`/`stacks`/`turns`/`merge`/`max_stack`/`uses`/`priority`/`condition`/`when_skill`/`min_level`); structural fields (action / target / timing / category / stat / channel) are decided by the library entry alone — anything else must be written as its own library entry. **The entry is the skill's "词条" (what this move does), not the thing that ends up on a combatant** — the two are distinct objects: `delivery = "instant"` (default) executes in place at its `trigger` phase and never enters the zone; `delivery = "zone"` is a **combat state** that gets mounted onto a combatant and settles at its `settle` phase (omitted = permanent stat/channel modifier). `value` is a number (flat), `{flat, percent}` or `{set}` (channel override only); `growth` scales it per stack: `value × (1 + growth×(stack−1))`. Zone entries are mounted by a registered **applier** (`apply`, default `mount`; e.g. `apply_poison`, `apply_element`). The term is deliberately **not** "词条" — that word already means "default data entry" (`docs/native-entries-catalog.md` 原生词条 / talk-common 行为词条) in this project.
_Avoid_: Calling them 词条, calling both the entry and the mounted state "效果", inlining full effect definitions in skills (defeats the shared library), overriding structural fields from the skill line, `mode`/`k`/`merge_group` (removed in contract v4.0)

**Combat state**:
A live effect instance residing on a combatant during a battle — what a UI shows as BUFF/DEBUFF. Stored in `combatant.zone` (exposed as `getCombatState().combatants[id].effects[]` with display name, `stack`, `remainingTurns`, `category`, `trigger`, `value`, `origin`, `originId`). Its `id` is the **library entry name** (so two different skills applying 流血 share one instance and merge by `merge`), and its `origin` records who put it there: `skill` (mounted by a skill's effect entry; `originId` = skill id), `passive` / `talent` (compiled at battle start from a passive ability / combat talent — these use a composite id like `passive:内功心法#回血` and are forced to `duration = "battle"`), or `system` (mounted directly via the plugin API). A combat state is *not* a status-system status effect — status-system owns out-of-combat states in `definitions/status-effects.toml`; combat states live only inside one battle and are never written back.
_Avoid_: Confusing it with a battle effect entry (the library definition), with status-system's `status_effects`, parsing the id string to learn the origin, treating `zone` as a flat list (it holds skill-mounted debuffs, passive/talent constants, and untriggered permanent modifiers alike — filter by `origin`/`category`)

Uniqueness is **per id, not per name**: skill↔skill mounts merge (same id), but a skill-mounted instance and a passive/talent-compiled instance of the same entry coexist as two independent instances that each tick their own duration. Merging across origins was rejected deliberately — it would neuter a "temporary boost" skill (the constant instance would swallow or downgrade it), and conversely a passive constant must not be overwritten by a temporary buff. `origin` makes that split visible without parsing id strings, and it is load-bearing for three concrete things: **dispel/cleanse** must only touch `origin='skill'` entries (passive/talent entries are innate capability, not a removable affliction), the **UI** must render passive/talent entries as "常驻" rather than "0 turns" and can list only real afflictions in the buff bar, and **logs** can attribute a tick to its source (「【内功心法】回复 200 气血」).

**Faction**:
An organization defined in `definitions/factions.toml`. Fields: `name`, `description`, `type` (sect/clan/gang/government), `ranks` (array of rank names, ordered high to low). Stored on character entity as a map: `factions = { 华山派 = "弟子" }`. Accessed in conditions via `character.{id}.factions.{factionId}` (returns rank string or false if not a member). Modified via `set_field` effect. No dedicated faction-system plugin — factions are labels for conditions and grouping.
_Avoid_: Faction as an attribute, faction system plugin (unnecessary for MVP)

**Dialogue**:
The rendering pipeline for character speech and story text. Accepts `emitLine(text, speaker?, displayMode?)` from any system. Dialogue content is tiered: (1) plain text + `{var}` interpolation, (2) TOML conditions + random line selection, (3) JS templates, (4) full JS scripts. Only tiers 1-2 ship in the MVP. Two data structures feed the pipeline: reactive lines (scene-triggered, non-interactive) and conversations (interactive, branching).
_Avoid_: Dialogue as a stand-alone feature, sequencing logic in the dialogue system

**Reactive line**:
A short, non-interactive character speech triggered by a game event (e.g. greeting on encounter, reaction to taking damage). Defined in `dialogue.toml` as `[[lines]]` entries with `scene`, `condition`, and `text` fields. Multiple lines matching the same scene with satisfied conditions → random selection. No branching, no player choices. Output goes to the narrative log.
_Avoid_: Branching dialogue, player interaction, conversation node

**Conversation**:
An interactive, branching dialogue tree with player choices. Defined as one TOML file per conversation under a character's `conversations/` directory. Contains `[[nodes]]` with `id`, `lines`, `choices`, `effects`, `condition`, and `next` fields. Triggered by the `start_conversation` effect (registered by dialogue-system plugin). Runs in dialogue mode. Ends when a terminal node (no choices, no next) or an `exit_mode` effect is reached. When the player uses a "talk" command, the dialogue system auto-selects the first conversation whose condition is met.
_Avoid_: Reactive line, non-branching speech, hardcoded conversation selection

**Dialogue node**:
A single point in a conversation tree. Fields: `id` (unique within conversation), `lines` (array of text strings to display), `choices` (array of `{text, next, condition?}` — player-selectable options linking to other node ids; `condition` controls visibility of the choice), `effects` (optional — effects executed when node is reached), `next` (shortcut for single-option auto-advance to the next node id). A node with no choices and no `next` is a terminal node. Conditions live on edges (choices) and the conversation root, not on nodes — if you don't want a node reachable, gate the choices that lead to it.
_Avoid_: Scene, reactive line, node-level condition

**Narrative log**:
The unified scrolling text display that shows all game events in chronological order. Any system writes to it via `narrativeLog.write(text, type, source?)`. Entries are displayed together regardless of type. Old entries auto-evict (configurable limit, default 1000). The log is NOT persisted in saves — it's a session-only record.
_Avoid_: Per-system log panels, persisted log, event-as-log

**Log entry**:
A single line in the narrative log. Fields: `text` (the content), `type` (extensible category key, e.g. `combat`, `dialogue`, `system`, `map`, `choice`, `dialogue_choice`), `source` (plugin ID), `timestamp` (game time when written), `interactive` (optional boolean — marks entries that accept player interaction, e.g. map views and dialogue choices), `consumed` (optional boolean — set true when an interactive entry has been acted upon, preventing further interaction), `payload` (optional any — type-specific data, e.g. choices array for `choice` type, location data for `map` type). Default types: system, combat, dialogue, movement, item, quest, skill. Plugins register custom types and may provide custom UI renderers for them. UI renders all types in a single scrollable panel but can style each type differently (color, icon, indentation). Interactive entries render as interactive components (MapView, choice list) instead of plain text.
_Avoid_: Fixed type enum, per-type display panels, interactive entries without consumed state

**Combat turn**:
Combat-base emits standard events (`combat:start`, `combat:turn`, `combat:end`). The `combat:turn` payload includes `actor`, `action`, `target`, `effects[]`, and `before`/`after` state snapshots of the target. Action order is determined by participant speed.
_Avoid_: Fixed player/enemy alternating turns

**Quest step type**:
Types supported in MVP: `dialogue` (delegate to dialogue-system), `combat` (delegate to combat-system), `objective` (track kill counts, item counts, etc. internally), `reward` (execute effects), `spawn` (create character/item), `condition` (check game state, branch via `next` if met or `else` if not met; `else` is optional — if omitted, the quest waits at this step until the condition becomes true), `goto` (explicit jump to another step by id). All types support the branching mechanism via `next`, `choices[].next`, `on_win`/`on_lose`.

**Quest**:
A TOML file defining a multi-step mission. Top-level fields: `id`, `title`, `description`, `type` ("main" or "side" — classification label only), `prerequisites` (optional — list of quest IDs that must be completed first), `auto_start_condition` (optional — condition that auto-starts the quest when met). Steps are `[[steps]]` entries with `id`, `type`, type-specific fields, and `next`/`on_win`/`on_lose`/`else` for branching. Quests start either via `auto_start_condition` or via the `start_quest` effect. Quest state (current step, completed steps, objective progress) is stored in the quest entity and saved with the game.

**Quest objective**:
A sub-structure of `objective` step type, defining what the player must do to advance. Format: `{type, ...params}`. Core types registered by quest-system plugin: `reach_location` (listens `map:arrived`), `kill_count` (listens `combat:end`), `collect_items` (listens `item:added`), `talk_to` (listens `dialogue:end`). When the objective condition is met, the step auto-advances to `next`. Plugins can register additional objective types via the quest-system API.
_Avoid_: Hardcoded objective types, polling-based objective checking

**Sandbox**:
JavaScript execution environment using `new Function()` with a frozen read-only context object. The context exposes the full game state snapshot (player, time, location, getEntity, getBinding). Script timeout protection (5s) is implemented via acorn AST instrumentation — the parser inserts time-check statements into loop bodies before evaluation.
_Avoid_: eval(), unguarded Function, no timeout

**Character behavior**:
Layered position calculation for characters. Layer 1 (MVP): `home_locations` weighted (auto-normalized) + `time_rules` + `activity` probability (0=never moves, 0.5=50% chance per hour trigger). Layer 2: following relationships (implemented 2026-08-10 by follow-system). Layer 3: group/social network effects. Position is computed on demand when the player enters a location — iterate all characters, filter by home_locations matching the target area. Secondary indexes are not needed for MVP (600-char traversal is sub-millisecond). AI movement runs on every `game:hour_changed` for ALL characters (not just current+adjacent), with `activity < 0.3`降频 (every 5 hours via `hour % 5 == 0`). Movement decision: time_rules first (hour_range match → weighted random target), then home_locations re-weighted, no home_locations → no move. Characters with `sp_flag.offline` or controlled by follow-system (`is_follow ≠ 0`) are skipped by the regular AI.
_Avoid_: Full-world simulation, frame-driven AI movement, premature indexing, only simulating current+adjacent characters

**Follow**:
The companionship system (同行), owned by the follow-system plugin, replicating erArk's `sp_flag.is_follow` int semantics: 0 not following / 1 intelligent (followers at the player's location teleport-sync on player move, arriving together; regular AI skips them via `follow.isControlled`) / 2 forced (move to player position every game hour) / 3 removed (Arknights-specific) / 4 summon (TODO — stored + warning, AI not implemented, premise `IS_FOLLOW_4` registered as a reminder). Auto-end on: fatigue (optional binding `hp` ≤ 1, unbound = skipped with warning), character offline (`character:offline`), hidden-sex start (h-hidden calls the follow API). Followers do not greet on arrival (dialogue-system `registerSceneCharFilter` greet filter — generic scene-char suppression hook). Condition mirrors `character.{id}.following` (boolean) and `character.{id}.follow_mode` (number) live on the entity top level, kept in sync with `sp_flag.is_follow` by the single write point `setFollowMode`. No follower count limit (erArk's `follow_count` is dead code). Events: `follow:started` `{character, mode}`, `follow:ended` `{character, reason}`.
_Avoid_: Boolean follow state, per-system instruction folders (system-level instructions live in the native-instructions plugin), direct writes to sp_flag.is_follow from other plugins (use the follow API)

**Offline**:
A character lifecycle state (前置, 2026-08-10) where the character leaves the active world: `sp_flag.offline = true`, `current_location` cleared, `character:offline` `{id, reason?}` emitted. Owned by character-system (`setOffline`/`setOnline`/`isOffline`); the offline event is the universal cleanup contract — each plugin owning "in-world activity state" cleans its own domain (follow-system ends follow with reason `offline`; h-core/hidden/status handlers are TODO hooks until 装袋/打晕 instructions land). Identity data (attributes/items/experience; relation records are owned separately by relationship-system) is never touched. Offline characters are skipped by AI movement and are not re-placed on load. Future instructions (bagging, knocking out) call `setOffline`.
_Avoid_: Centralized cleanup in character-system (layer violation), per-instruction ad-hoc offline cleanup, re-placing offline characters on load

**Scene**:
A free-form string identifying a reactive-line trigger context (e.g. `greet`, `hurt`, `rest`, `move`, `enter`). Scenes are not predefined by the engine — mods and plugins define them. Other systems call `dialogue.triggerScene(scene, charId?)` after performing actions; dialogue-system matches scene + condition against reactive line definitions and outputs to the narrative log. Scene-based口上 = the engine's演出 pipeline — nearly every command triggers a scene (rest→rest scene, move→move scene, combat hit→hurt scene). If no matching lines exist for a scene, output is silently skipped (not every scene has口上).
_Avoid_: Hardcoded scene list,狭义 dialogue (口上 = 演出 not just conversation), requiring every scene to have lines

**Reactive line priority**:
Three-tier口上 system: (1) scene通用口上 (`definitions/scene-dialogue.toml`) — location/environment descriptions, not bound to a character; (2) character通用口上 (`definitions/character-dialogue.toml`) — fallback default lines for characters without专属口上; (3) character专属口上 (`characters/dialogue/{charId}/dialogue.toml`) — custom lines for specific characters. When triggerScene is called with a charId: character专属 > character通用 (fallback), scene通用 outputs independently (both scene + character lines output if both match). Without charId: only scene通用 is checked. All character tiers (named/roster/npc) can have专属口上.
_Avoid_: Assuming only named characters can have专属口上, scene vs character as either/or (both output)

**Text formatting**:
A Markdown-subset + extension syntax supported in narrative log entries and口上 text, parsed by the NarrativeLog renderer. Supported: `**bold**`, `*italic*`, `~~strikethrough~~`, `||spoiler||` (black box, click to reveal like decryption), `{{color:#RRGGBB text}}` / `{{color:#AARRGGBB text}}` (hex RGB with optional alpha transparency), `{{font:fontname text}}` (custom font), `{{size:large text}}` (font size). Enables rich演出 in text-based gameplay.
_Avoid_: Full Markdown, HTML injection, era-style @b@ tags

**Migration**:
A version compatibility script applied to save data when the mod version changes. Each migration file covers one version step (1.0→2.0). On load, the engine compares the save's mod version with the current mod version and executes all missing migration steps in order. Migrations run ON THE IN-MEMORY COPY of the save data, never on the original save file. If any migration fails, loading is aborted and the save file remains intact (safe retry). Supported operations: rename fields, set defaults, run script transforms (sandbox). Persisting the migrated data only happens when the player next saves.
_Avoid_: Live migration on the save file, partial migration with silent skip, template-based recovery instead of migration

**Status effect**:
A persistent condition on a character (e.g. poison, drunk, buff) defined in `definitions/status-effects.toml`. Managed by the independent `status-system` plugin (not combat-base) because status effects interact with many systems beyond combat — dialogue (drunk → more 好感度 gain), commands (春药 → unlock H commands), conditions (中毒 → threat success bonus). Fields: `name`, `description`, `category` (debuff/buff/neutral), `duration` (minutes, -1 = permanent), `tick_interval` (minutes between tick_effects), `stackable`, `max_stack`, `tick_effects` (effects executed on each tick), `on_apply_effects`, `on_remove_effects`. Applied via the `apply_status` effect type (registered by status-system). Removed via `remove_status` effect type or natural duration expiry. Tick on `game:hour_changed` events. Runtime state on character entity: `{id, remaining_duration, stack, last_tick_game_time}` — saved with the character. Status-system registers condition fields: `character.{id}.status.{statusId}` (boolean), `character.{id}.status.{statusId}.stack` (number), `character.{id}.status.{statusId}.remaining` (number). combat-base depends on status-system for combat buffs/debuffs.
_Avoid_: Status effects tied to combat, status without condition integration, hardcoded status types

**Status stacking**:
When `apply_status` is applied to a character who already has that status: duration is ALWAYS refreshed to the new duration (reset the timer); stack increments by 1 if `stackable=true` and current stack < `max_stack`; stack stays unchanged if `stackable=false` or already at `max_stack`. Summary: refresh duration + increment stack up to max_stack. This is a single rule with no case-by-case logic — mod authors remember "re-applying always refreshes the timer and adds a stack if possible."
_Avoid_: Complex per-status stacking rules, ignore-on-max without refresh, duration preservation

**Status tick scaling**:
When tick_effects execute on a tick, numeric effects (modify_attribute, etc.) have their `value` multiplied by current `stack`. Non-numeric effects (apply_status, narrative_output, etc.) are repeated `stack` times. This scaling is performed by status-system internally — mod authors write tick_effects once, the engine multiplies by stack. A stack=3 poison with `tick_effects = [{type = "modify_attribute", params = {attr = "气血", value = -5}}]` deals -15 per tick.
_Avoid_: Mod authors writing per-stack effects, tick without scaling, scaling on non-numeric effects without repetition

**Effect target**:
A field on every effect specifying who the effect acts upon. Valid values: `self` (the source character), `selected` (the UI-selected character, default if omitted), `player` (the player character), `all_enemies` (all hostile characters in combat context). combat-base registers additional values: `all_allies`, `target` (current combat target). Non-combat contexts where combat-only targets are invalid → effect silently skipped + warning. If `selected` is null → effect silently skipped + warning.
_Avoid_: Hardcoding target in effect params without field, unresolvable target silently doing nothing without warning

**Selected**:
A UI state (Pinia-managed, not saved) indicating which character the player has clicked on for interaction. Set when the player clicks an NPC; cleared when leaving a location or closing the NPC panel. In combat, set to the current combat target. Referenced in conditions as the `selected` prefix: `selected.好感度 >= 60` resolves to the selected character's 好感度. If no character is selected, `selected.xxx` condition paths return default values (see Condition default values) and `target = "selected"` effects are silently skipped + warning.
_Avoid_: Persisting selected in saves, selected as a real entity field, selected persisting across location changes

**Condition default values**:
When a condition path resolves to a non-existent field, the condition engine returns a default value instead of throwing: numbers → 0, strings → "" (empty), booleans → false, array-contains checks → false, non-existent character → same defaults. Relationship axis reads via `relationship.<actor>.<target>.<axis>` fall back to the axis `default` in `relationship-system/data/default/relationship.toml` (currently 0). The condition engine NEVER throws on missing paths — this allows one condition expression to work across characters with different attribute sets. Mods needing to distinguish "missing" from "zero" use `condition_script` (JS hooks can check null).
_Avoid_: Throwing on missing paths, returning null (comparison semantics unclear), different behavior per path type

**Effect id and depends_on**:
Effects in a group may carry an optional `id` field (string, unique within the group) and an optional `depends_on` field (string, referencing another effect's id). Execution is sequential in array order. An effect with `depends_on` executes only if the referenced effect succeeded (did not throw and did not return false). If the dependency failed, the dependent effect is skipped (not an error — this is branching logic). Cyclic dependencies and references to non-existent ids produce load-time errors (file + line + reason). MVP does NOT do topological sorting — array order + skip is sufficient.
_Avoid_: DAG scheduler (premature), depends_on referencing array index (fragile), silent execution of dependents when dependency failed

**Body item**:
A physical H-related item occupying one of 15 numbered body slots (0-14) on a character, tracked separately from clothing equipment. Examples: drugs (slot 8-12), toys (slot 0-7), condoms (slot 13), gag (slot 14). Each slot stores `{itemId, active, expiry?}`. Body items are managed independently per character — the player character and each NPC have their own body_items array. Body items have effects that fire either once on use (consumable) or on every action tick (persistent). The slot index determines the item's purpose, and the item definition's `body_auto_remove` field controls lifecycle (auto-remove at H end / on expiry / manual only).
_Avoid_: Mixing body items with equipment, treating body items as clothing, assuming body items are shared between characters

**Body item slot**:
One of 15 numbered positions (0-14) in a character's `body_items` array. Slot assignment is defined by the mod (e.g. via a body_slot field on items.toml or a separate body-slot mapping). Convention matches erArk: 0-7 = toys, 8-12 = drugs, 13 = condom, 14 = gag. Slots 8-12 support expiry (drugs have duration); slots 0-7, 13-14 support auto-remove on H end or manual removal.
_Avoid_: Hardcoding slot ranges in engine code

**Item use**:
A field on item definitions (`use` in items.toml) that determines how and when the item can be used. Values: `self` (use from inventory on self, exploration-only), `target` (use on selected character, exploration-only — body mod drugs, gifts), `h_drug` (use during H mode, goes into body_item slot 8-12 — lubricant, aphrodisiac, contraceptives), `h_toy` (use during H mode, goes into body_item slot 0-7 — vibrator, nipple clamp), `h_special` (H mode, context-dependent special logic — condom auto-checked on ejaculation), `equip` (equip to an equipment slot — weapons, armor, clothing), `gift` (give as gift, calculates favorability via gift formula), `key` (special/quest item, no standard use flow).
_Avoid_: Single use model for all items, hardcoding use logic per item id in engine code

**Body auto remove**:
A field on item definitions (`body_auto_remove`) controlling the lifecycle of a body item in its slot: `h_end` (auto-removed when H scene ends — e.g. milking machine, blindfold, anal beads), `manual` (removed only by player action — e.g. persistent toys like nipple clamps), `expiry` (auto-removed when duration expires — e.g. drugs like contraceptives). Default is `manual`.

**Item tick effect**:
An ongoing effect on a body item that fires on every gameplay action tick while the body item is `active`. Implemented by combining body_item slot occupancy with a status-system status_effect that handles the tick interval, tick effects, and expiry. When the status expires (or is removed manually), the body_item slot is automatically deactivated.
_Avoid_: Separate tick loop for body items, linking tick behavior directly to body_item without status-system

**Ability progression**:
The mechanism by which abilities gain XP and level up. Managed by the independent `ability-progression` plugin (src/plugins/). Ability definitions declare `max_level` (0 = levelless), `xp_curve` (linear/exponential/custom), `xp_per_level` (number or array). Mod authors write abilities in shorthand: `abilities = { 华山剑法 = 3 }` (level only). The engine expands to full structure: `{ level: 3, xp: 0 }`. XP is gained via the `gain_ability_xp` effect (registered by ability-progression). On level-up: XP resets to 0, level increments, `unlocks` are checked (auto-grant sub-abilities/talents), `character:ability_up` event fires. Levelless abilities (max_level=0) cannot gain XP — `gain_ability_xp` on them is silently skipped. The full structure (with XP) is what gets saved.
_Avoid_: Mod authors writing XP values, XP stored separately from abilities, leveling without unlocks check

**Time advancement**:
Game time advances only during EXECUTING state, never during IDLE. Every action that enters EXECUTING has a `time_cost` (in minutes). IDLE operations (browsing NPCs, viewing menus, selecting commands) do NOT advance time. Defaults: movement 30 min (cross-region 60, same-area 5), item use 5 min, dialogue 10 min, combat turn 1 min. `time_cost = 0` is valid (instant action, still enters EXECUTING). All time advancement goes through the `advance_time` effect — no system advances time directly. Time modifiers (fatigue, martial arts) apply as `final = (base + sum(additive)) * product(multiplicative)`.
_Avoid_: Time advancing during IDLE, systems bypassing advance_time effect, time_cost without default

**Cross-file reference validation**:
A two-phase validation system. Phase 1 (load-time, blocks loading): validate all static ID references — location exit targets, ability unlocks, quest step character/conversation references, bindings attribute names, dialogue node choices.next, effect depends_on. Errors include file + line + invalid id + suggestion (nearest match or list of valid ids). Phase 2 (runtime, warning + skip): validate dynamic references — apply_status status id, start_conversation conversation id, modify_attribute attr (via binding resolution). Runtime failures do not crash the game; they produce a warning and skip the effect.
_Avoid_: All validation at runtime (slow debugging), all validation at load-time (can't check dynamic refs), silent validation failures

**Game startup flow**:
The user-facing sequence: engine initializes (10-step init sequence) → if `active_mod` is empty, show mod selection screen → load selected mod → show title screen (engine-provided UI with mod's title text/image) → player chooses: "新游戏" (triggers character creation → game starts), "继续冒险" (show save list → load save → game starts), "设置" (show settings panel), "切换模组" (back to mod selection). The title screen is engine-provided (not mod-customized UI); mods only supply title text, image, and description via `meta.toml`. Character creation only runs for new games, never for save loading.
_Avoid_: Mod-customized title screen UI, character creation on save load, skipping title screen

**Body feature state model**:
A per-character model for body dimensions that change with arousal and age. Each feature stores its adult base values — penis S=83 length/girth with expansion coefficients and absolute maximum hardness; vagina resting depth/cavity with expansion/contraction coefficients; height with its adult base; weight with its adult base; body-fat rate with its adult base; shoulder width with its adult base — sampled once at birth and shared by child and adult. Current dimensions are derived on read as `adult base × feature age factor` and then the state curve; only the base values (plus the character's age attribute and state) are persisted. A later game effect may rewrite any base value.
_Avoid_: Storing both flaccid and erect sizes, deriving dimensions from a stored "current" value, per-system duplicate formulas, storing a separate child flaccid base

**Relative hardness (S)**:
The character's current hardness as a percentage, 0-100, stored as `body_shape.相对硬度` (RigiScan-inspired: sustained 82.9%, single-event peak 91.4%, theoretical 100). Normal content keeps S in 0-91; the (91, 100] "super" band is opened only by talents or special states. S is distinct from 欲情 (the daily-reset psychological arousal parameter) — the H system decides how to set it. S is stored on the character so conditions and UI can read it; callers may also pass an explicit S for hypothetical calculations. This is the male penis model; the female vagina uses a binary state instead.
_Avoid_: Treating S as identical to 欲情, letting normal content reach 91-100 freely, computing hardness with a second curve

**Adult base (S=83)**:
The character's adult default erection, anchored at S=83 (the RigiScan sustained state), sampled from the adult distribution once at birth. Character data stores this base instead of the child's current flaccid size; the current reference is `adult base × age factor`, and flaccid (S=0), normal max (S=91), super max (S=100), and current sizes are derived. For an adult the age factor is 1, so the current reference equals the stored base. The anchor is a reference point, not a curve change — moving it rescales the stored constant without altering the curve shape.
_Avoid_: Storing flaccid as the canonical value, treating S=83 as the maximum, treating the child's current size as the stored truth

**Age growth factor**:
The per-age multiplier applied to a feature's adult base to get the current dimensions. It comes from that feature's `growth` data (`age_start`, `age_mature`, `factors` per channel): male penis 16, female vagina 12, female height 15, female weight 18, female body-fat rate 16, female shoulder width 18; future features define their own. Age is read from `base.年龄` (ATTR.AGE); missing age is treated as adult (factor 1), `age<=0` uses the feature's `age_start` factor (height/weight/body-fat/shoulder 0–1 is skipped, so birth counts as age 1). The growth module only updates `base.年龄` — sizes, stage, tier, and mirror follow automatically. Hardness/coefficients are not age-scaled.
_Avoid_: Storing per-year sizes, re-rolling the adult base at maturity, a global adult age, treating the 15–16 child study absolute value as the adult level

**Growth stage**:
A per-feature label `阶段: '成人' | '儿童'` plus boolean `是否成年`, derived from that feature's own growth data: missing age or `age >= age_mature` → 成人; otherwise 儿童. The adult stage is the canonical case: current = stored adult base (factor 1). A child stage projects the adult base by the feature's age factor. At one age different features can have different stages (e.g. vagina adult at 12, height adult at 15, body-fat adult at 16, weight adult at 18, shoulder adult at 18, penis child until 16).
_Avoid_: A global stage, one feature's age_mature deciding another's stage, treating adult as a special branch

**Current vs adult base**:
The stored field is the adult base (`成年基准长度/围度` for the penis, `成年基准静息深度/腔径` for the vagina, `成年基准身高` for the height, `成年基准体重` for the weight, `成年基准体脂率` for the body-fat rate, `成年基准肩宽` for the shoulder width); the metrics/condition paths `常态勃起/疲软/正常最大/当前` all mean the current value (base × age factor), and `成年基准*` means the stored value. For an adult the two are equal. The `档名` is the current normal-max tier; `基准档名` is the adult-base normal-max tier. `getPenisSizeRank` exposes the current normal-max tier rank (0–3, used by `jj_0~3` / pain-adjust); there is no `base` mirror. The height has `身高档` (current) / `基准身高档` (base) and `hgt_N` uses the current tier; the weight, body-fat rate, and shoulder width have no tier.
_Avoid_: Using `常态勃起` for the stored value, making the adult base derived from the current size, mixing up current and base tiers, treating the adult as a special branch

**Expansion coefficient**:
The ratio between normal-max (S=91) and flaccid (S=0) size, one per dimension (length/girth). It is combined with the Hill curve to derive every intermediate state. A coefficient below 1 is invalid (arousal must not shrink the organ).
_Avoid_: Interpreting the coefficient as normal-max divided by the S=83 reference, allowing coefficients below 1

**Absolute hardness (A_max)**:
The per-character rigidity at S=100, measured in gf. Current hardness = A_max × S/100. There is no separate hardness curve because S already is the relative hardness percentage. A_max is one of the five initial values sampled at birth; it is not scaled by age.
_Avoid_: Treating hardness as a percentage only, adding a hardness super-channel, giving A_max a curve of its own, age-scaling A_max

**Penis generation tails**:
The five initial values are sampled at birth with low/high uniform tails that intentionally overlap the main distribution's ends (2026-10): length 90% `N(12.42,1.63²)|[7,20]` + 5% `U(1,10)` + 5% `U(14,22)`; girth (circumference, cm) 90% `N(10.75,1.34²)|[6,16]` + 5% `U(3,9)` + 5% `U(12,17)`; kL 80/10/10 with low 1.02–1.30 / high 1.90–2.80; kC 80/10/10 with low 1.02–1.20 / high 1.40–1.70; A_max 90% `N(795,175²)|[300,1500]` + 5% `U(100,500)` + 5% `U(1300,2000)` (the exception group is off by default). The tails are sampled once and reused by the child (current = adult base × age factor); only the out-of-range segments (<7 / >20 / <6 / >16) come purely from the tails. The generated girth is the circumference; the content word 粗细 is the diameter (girth/π).
_Avoid_: Treating the tails as non-overlapping extreme ranges, treating the generated girth as a diameter, re-rolling tails per age, age-scaling the coefficients or hardness

**Diameter vs circumference**:
Storage and formulas use circumference (围度, cm) so girth is comparable with chest/hip. Content, conditions, and imported data use diameter (直径, cm) — the everyday word 粗细. Diameter = circumference/π; import converts diameter × π. The two are never stored together.
_Avoid_: Storing both diameter and circumference, exposing circumference in conditions, forgetting the ×π at import

**Adult vaginal base**:
The female character's adult resting vaginal depth (D0) and mid-segment cavity diameter (W0), both cm, plus depth/inner expansion and outer contraction coefficients. Sampled once at birth, shared by child and adult, and modifiable later. The current resting values are `adult base × female age factor`; the excited values multiply the current resting values by the state coefficients. For an adult the age factor is 1, so the current resting values equal the stored base. Stored in `body_shape.阴道`; a child's initial resting values are an input (setVaginaResting) that is converted back to the adult base.
_Avoid_: Storing the child's current resting values as the canonical truth, treating the cavity as a circumference, using the male penile S model for the vagina

**Vaginal state (静息/兴奋)**:
A binary state (no continuous S/Hill) selecting the resting or excited formulas. `状态` is stored in `body_shape.阴道` (default 静息), written by the H system via setVaginaState; getVaginaMetrics can take a hypothetical state. The excited state applies the full coefficients (depth kD, inner kW_inner, outer kW_outer); no partial response. Orgasm rhythmic contraction is out of scope.
_Avoid_: Reusing penile 相对硬度 S, adding a Hill curve for the vagina, modeling partial arousal

**Vaginal segment ratios**:
The inner and outer segment cavity diameters are proxies derived from the mid-segment W0 by fixed ratios (1.08 inner, 0.87 outer); the mid-segment is the base and does not change with state. The outer segment contracts on excitement (kW_outer 0.5–0.7); the inner expands (kW_inner). Only the ratios are stored as data; the three segments are not three independent truths.
_Avoid_: Storing three independent segment values, applying a coefficient to the mid segment, treating the ratios as per-character randomness

**Per-feature growth**:
Each feature owns its own growth data (`age_start`, `age_mature`, `factors` per channel): male penis `age_mature=16`, female vagina `age_mature=12`, female height `age_mature=15` (0–1 skipped, birth counts as age 1), female weight `age_mature=18` (0–1 skipped, birth counts as age 1), female body-fat rate `age_mature=16` (0–1 skipped, birth counts as age 1), female shoulder width `age_mature=18` (0–1 skipped, birth counts as age 1); future female chest etc. define their own. There is no global adult age; `body_shape` only shares the character's `base.年龄` input. `growthFactor(age, growth, channel)` returns 1 for adults/missing age; `growthStage(age, growth)` returns the per-feature `阶段`/`是否成年`. Runtimes do not read each other's thresholds.
_Avoid_: A global adult age, one feature's threshold affecting another, sharing factor tables between features, treating adult as a special branch

**Adult height base**:
The female character's adult height (cm), sampled once at birth from the 90% main `N(158.5,6.5²)` truncated `[145,178]` / 5% low `U(135,145)` / 5% high `U(178,192)` distribution and stored in `body_shape.成年基准身高`. The current height = base × height factor; 0–1 is skipped (birth counts as age 1); 15 is mature (15+ current = base). Current tier = tier(current); base tier = tier(base); `hgt_N` uses the current tier. The height is the vertical skeleton for later girth features.
_Avoid_: Storing the current height as the canonical value, re-rolling the adult height at maturity, using the child's current height as the base, an 18-year height maturity, independent child sampling

**Height growth factor**:
The 0–15 height multiplier from `[body_shape.height.growth.factors.height]`: 0/1 = 0.3095 (birth counts as age 1), 2 = 0.5430, 7 = 0.7596, 12 = 0.9489, 14 = 0.9875, 15 = 1.0; 16–18 are not growth data (15+ adult). The multipliers are each age's mean divided by the stable 18-year value 160.6. Child SD = adult SD (6.5) × factor; the age-specific SD table is a reference (approximate). Missing age → adult; `age<=0` uses the 0/1 factor. The height growth uses the same `FeatureGrowthDef`/`growthFactor`/`growthStage` contract as the penis/vagina.
_Avoid_: A child-specific SD table as the canonical dispersion, treating age 0 as a separate 49.7 birth length, growth after 15, a global height age

**Adult weight base**:
The female character's adult weight (kg), sampled once at birth from the 90% main `N(51,8²)` truncated `[40,78]` / 5% low `U(30,40)` / 5% high `U(78,92)` distribution and stored in `body_shape.成年基准体重`. The current weight = base × weight factor; 0–1 is skipped (birth counts as age 1); 18 is mature (18+ current = base). No tier; no BMI/body-fat coupling: the weight and height are independent features, and the body-fat feature later reads the current/base height and weight. The truncation shifts the main mean up to ≈52.33 and the overall mean to ≈53.1.
_Avoid_: Storing the current weight as the canonical value, re-rolling the adult weight at maturity, using the child's current weight as the base, constraining weight by BMI/body fat, a height-coupled weight

**Weight growth factor**:
The 0–18 weight multiplier from `[body_shape.weight.growth.factors.weight]`: 0/1 = 0.1828 (birth counts as age 1), 2 = 0.2318, 7 = 0.4404, 12 = 0.7930, 15 = 0.9691, 16 = 0.9883, 17 = 0.9959, 18 = 1.0. The multipliers are each age's mean divided by the 18-year terminal value 51.41. Child SD = adult SD (8) × factor; the age-specific SD table is a reference (approximate). Missing age → adult; `age<=0` uses the 0/1 factor. The weight growth uses the same `FeatureGrowthDef`/`growthFactor`/`growthStage` contract as the penis/vagina/height.
_Avoid_: A child-specific SD table as the canonical dispersion, treating age 0 as a separate 9.4 birth weight, growth after 18, a height-coupled weight

**Adult body-fat base**:
The female character's adult body-fat rate (%), sampled once at birth from the 90% main `N(26.5,4.5²)` truncated `[17,35]` / 5% very-low `U(10,17)` / 5% very-high `U(35,45)` distribution and stored in `body_shape.成年基准体脂率`. The current body-fat rate = base × body-fat factor; 0–1 is skipped (birth counts as age 1); 16 is mature (16+ current = base). No tier; the feature is independent of height/weight (does not read them, no BMI); the body-composition feature later reads height, weight, and body-fat rate. The truncation shifts the main mean to ≈26.39 and the overall mean to ≈26.43; the 45% high tail is a stress-test bound, not a healthy-aesthetic norm.
_Avoid_: Storing the current body-fat rate as the canonical value, re-rolling the adult body-fat rate at maturity, using the child's current body-fat rate as the base, coupling body-fat generation to height/weight/BMI, treating the 43% tail as normal

**Body-fat growth factor**:
The 0–16 body-fat multiplier from `[body_shape.body_fat.growth.factors.body_fat]`: 0–3 = 0.6441 (3 years and below share the 3-year anchor; birth counts as age 1), 4 = 0.6100, 5/6 = 0.5929, 7 = 0.6100, 8 = 0.6441, 9 = 0.6953, 10 = 0.7456, 11 = 0.7968, 12 = 0.8471, 13 = 0.8983, 14 = 0.9495, 15 = 0.9828, 16 = 1.0. The multipliers are each age's mean divided by the reference terminal 29.5%. Child SD = adult SD (4.5) × factor; the 5.0% table SD is a reference. Missing age → adult; `age<=0` uses the 0–3 anchor. The adult distribution center 26.5% is a separate calibration from the reference terminal, so the curve has no fall at 16.
_Avoid_: A child-specific SD table as the canonical dispersion, treating age 0 as a separate 19.0 birth value, growth after 16, an 18-year body-fat maturity, a height-coupled body-fat rate

**Adult shoulder base**:
The female character's adult shoulder width (cm; source data in mm divided by 10), sampled once at birth from the 90% main `N(35.43,1.82²)` truncated `[30.4,38.7]` / 5% narrow `U(27.0,30.4)` / 5% broad `U(38.7,44.0)` distribution and stored in `body_shape.成年基准肩宽`. The current shoulder width = base × shoulder factor; 0–1 is skipped (birth counts as age 1); 18 is mature (18+ current = base). No tier; the feature is independent of height (does not read it, no hard ratio check); the shoulder/height ratio is derived for the future girth/composition feature. The truncation shifts the main mean to ≈35.30 and the overall mean to ≈35.27; the 44.0 high tail is a stress-test bound.
_Avoid_: Storing the current shoulder width as the canonical value, re-rolling the adult shoulder width at maturity, using the child's current shoulder width as the base, coupling shoulder generation to height, hard-constraining the shoulder/height ratio now

**Shoulder growth factor**:
The 0–18 shoulder multiplier from `[body_shape.shoulder.growth.factors.shoulder]`: 0/1 = 0.494 (birth counts as age 1), 2 = 0.536, 3 = 0.587, 4 = 0.635, 5 = 0.691 (1–5 inferred from the 6-year 26.5 anchor), 6 = 0.748, 7 = 0.776, 8 = 0.804, 9 = 0.833, 10 = 0.861, 11 = 0.889, 12 = 0.917, 13 = 0.945, 14 = 0.965, 15 = 0.979, 16 = 0.988, 17 = 0.994, 18 = 1.0. Child SD = adult SD (1.82) × factor; the 1.5–1.8 cm table SD is a reference. Missing age → adult; `age<=0` uses the 0/1 factor. The 6–18 table is a piecewise approximation; the 18 table 35.4 vs the 35.43 base differs by 0.03 cm.
_Avoid_: A child-specific SD table as the canonical dispersion, treating age 0 as a separate 17.5 birth value, growth after 18, a height-coupled shoulder width, treating the inferred 1–5 values as measured data

**Shoulder/height ratio**:
The derived current shoulder width / current height (cm/cm), with the base ratio = adult-base shoulder / adult-base height. The normal value is ≈0.2235; the adult tails can produce ≈0.152–0.300. The ratio is exposed as conditions for content and the future girth/composition feature, which can apply a loose plausibility range (e.g. 0.17–0.28) as part of its joint feasibility check. The shoulder feature itself does not reject or resample on this ratio.
_Avoid_: Hard-rejecting shoulder generation by the ratio now, treating the ratio as a precise regression, using the ratio to override the stored shoulder base

**Girth/composition feature (future)**:
The next planned body feature reads the character's current/base height, weight, body-fat rate, and shoulder width; the shoulder width is the skeleton proxy in the girth formula, and a loose shoulder/height ratio is part of the joint feasibility check. The shoulder feature is intentionally independent (does not read height, no hard ratio check), so the girth coupling can be added without changing shoulder generation.
_Avoid_: Coupling shoulder generation to height now, hard-constraining the shoulder/height ratio in the shoulder feature, treating the shoulder as a precise regressor

**Female circumference module**:
The canonical algorithm library (2026-10, revised 2026-11) that generates `下胸围 / 罩杯差 / 胸围 / 腰围 / 臀围 / 大腿围 / 臀凸比` from the four adult bases (height, weight, body-fat %, shoulder), stores the adult bases in `body_shape.围度.成年基准`, and derives every current value = base × child factor (bust = under current + cup current; hip projection has no growth). It is the **only canonical source for chest/hip numbers**: the old `body_shape.胸围/臀围` static authored values, the old `[body_shape.chest/hip.tiers]`, the old derived talents, reconcile, multi-talent conflicts, and default-min lazy logic were deleted in 2026-11. “Big/small/tall/short” judgments are plain numeric range comparisons on the canonical fields (`body_shape.selected.围度.胸围/罩杯差/臀围/身高`), with no tier/talent state. `body_shape.selected.胸围/臀围` and `getBust/getHip` are numeric convenience aliases (setBust writes `罩杯差`, setHip writes `臀围`). The realistic module uses D factors sampled once at birth, low-FM compensation for chest/hip, ACG tails (underbust low 50–58, cup 0 2% + low 0.01–10 + high 18–28, waist 45–52/80–85, hip 62–80/100–125, thigh 30–40/72–80, projection 3.0–3.5), and an adult joint-constraint loop (bust>under, waist<hip, thigh<hip; BMI<13/>40 returns a rejection flag, BMI<15 & waist>hip resamples). Children skip the adult absolute BMI; the WHtR/WHR rules are the generation rules. The ACG mode reuses the same storage with its own `[body_shape.acg.circumference]` coefficients and a cup-class mixture.
_Avoid_: Writing the canonical values into a second chest/hip store, re-rolling the four bases inside the circumference module, treating D/β/γ as epidemiological parameters, applying the adult absolute BMI to children, storing the current circumferences as canonical

**Circumference D factor**:
The six independent/partly correlated per-character factors (`D_chest`, `D_hip`, `D_waist`, `D_proj`, `D_thigh_flesh`, `D_under`) sampled once at birth with the adult circumference bases; `D_chest` is independent N(0,1.25²) truncated [-3.5,3.5], `(D_hip, D_waist, D_proj)` are correlated (hip↔waist -0.4, hip↔proj -0.2) with the same σ/truncation, `D_thigh_flesh` and `D_under` are N(0,1²) truncated [-3,3]. They are reused by the child (current = adult base × factor), never re-rolled per age. Low-FM compensation multiplies the chest/hip D coefficients by `min(1 + 0.08×max(0, 13.515−FM), 2.5)`.
_Avoid_: Re-sampling D per age, treating D as a measured population distribution, letting D drive the underbust (D_under is separate)

**Child circumference factor**:
The per-age multipliers for the six circumference parts: waist from `H_child × WHtR(age)` (0.45 below 7, 0.425 for 7–16), hip from `waist / WHR(age)` (0.84 at 7 linearly to 0.76 at 16), underbust and cup separately (chest mean piecewise 7=56/10=63/13=79/16=82.5, child cup `1+0.8(age−8)` clamped [1,10], under = chest − cup), thigh from the 11–21 +11.2 cm growth (7≈38, 11≈40.3, 18=51.5), projection = 1 at all ages. 0/1–6 all use the 7-year factor; waist/hip/bust mature at 16, thigh at 18, projection has no maturity.
_Avoid_: Independent child age distributions, re-rolling D, applying the adult absolute BMI to children, growing the hip projection

**Chest/hip numeric judgments (no tiers/talents)**:
`body_shape.胸围/臀围` are not stored and no longer produce talent labels. The old `[body_shape.chest/hip.tiers]`, `syncChestHipTalents`, and `getChestTalent/getHipTalent` were deleted in 2026-11; `talk-common` and `h-pregnancy` conditions were migrated to canonical numeric ranges (`body_shape.selected.围度.胸围/臀围`, with the old tier boundaries 70/80/90/100 and 78/87 preserved as content-equivalent thresholds). Any feature that needs “is this character busty / big-hipped / tall” compares the canonical number directly; the default “busty” is visual bust (`围度.胸围`), while the bra-cup dimension is `围度.罩杯差`.
_Avoid_: Restoring a static chest/hip numeric field, reintroducing a tier/talent layer, using the cup difference as the default visual “busty” judgment

**Adult leg length base**:
The female character's adult full-leg length (cm), sampled once at birth from the adult height base H and the leg-to-height ratio `R_leg = 0.465 + 0.0015×(H−158.5) + 0.035×D_leg + N(0,0.018²)` with `D_leg ~ N(0,1²)` truncated [-3,3]; the main 95% clamps R_leg to [0.38,0.60] and the 5% high tail is `U(0.60,0.70)` (ACG long legs; there is no explicit low tail — the main clamp covers the short side). Stored in `body_shape.成年基准腿长`; the current leg length = base × leg factor; 0/1 is skipped (birth counts as age 1); 15 is mature (13–15 only grows slightly). No tier; the feature reads only the adult height base (not the current height, not weight/body-fat/shoulder); the leg/height ratio is derived. The adult mean is ≈75.2 cm; the high tail is 5%.
_Avoid_: Treating the leg length as an independent fifth initial value, reading the current height to derive the leg, coupling leg generation to weight/body-fat/shoulder, adding an explicit low tail

**Leg growth factor**:
The 0–15 leg multiplier derived from the child height mean × the age-specific R_child divided by the adult leg mean (R_child: ≤1 0.38, ≤2 0.40, ≤5 0.42, ≤10 0.44, ≤13 0.455, >13 0.46): 0/1 = 0.2563, 2 = 0.4733, 3 = 0.5448, 4 = 0.5875, 5 = 0.6280, 6 = 0.6961, 7 = 0.7283, 8 = 0.7671, 9 = 0.8006, 10 = 0.8366, 11 = 0.9051, 12 = 0.9408, 13 = 0.9649, 14 = 0.9898, 15 = 1.0. 0/1 share the factor (birth counts as age 1); 15 is mature; 13→15 grows only ≈2.6 cm ("the leg basically stops around 13; later height growth is mostly torso"). Child SD = adult SD × factor; the LMS/growth-velocity data is a reference anchor (approximation).
_Avoid_: A child-specific distribution, a 13-year hard maturity (jump), treating the child ratio as measured LMS values

**Leg/height ratio**:
The derived current leg length / current height (cm/cm), and the base ratio = adult-base leg / adult-base height. The normal value is ≈0.465; the 5% high tail reaches 0.60–0.70; the main is clamped to 0.38–0.60. It is exposed as conditions for content; the leg feature does not reject or resample on it.
_Avoid_: Storing the ratio, hard-rejecting generation by the ratio, treating the ratio as a precise regression

**ACG fantasy female model**:
An independent generation/growth model (2026-11) for Japanese anime/manga female characters, selected by `body_shape.模式` (`写实`/`ACG`) with mod-level `[body_shape] default_mode` (default 写实); realistic mode is unchanged. It shares the **same canonical generic storage fields** as the realistic female (adult bases `成年基准身高/体重/体脂率/肩宽/腿长` + `body_shape.围度.成年基准.*`) and only adds three stored algorithm fields: `模式`, `发育偏移` (global early-maturity offset, years ≥0, default 0), `胸臀偏移` (extra chest/hip early offset, years ≥0, default 0). There is **no `视觉年龄` field**; growth reads `base.年龄` (age_mature=16). Effective age = `base.年龄 + 发育偏移 + (cup/hip channels add 胸臀偏移)`, clamped 1–16; early offsets only advance the timeline. 1 year ≈ a 3-year-old's look (height 0.580×); 6–7 ≈ typical loli (.745/.765×); 10 = .855×; 12 = .92×; 14 = .978× height / .85× cup / .91× weight; 16 = 1.0. The adult (16) distributions: height 90% N(156.5,5.8²)|[142,170] + 5% U(135,142) + 5% U(170,182); body-fat 45% N(15.5,2.2²)|[10,18.5) / 30% N(20.5,2.2²)|[18.5,25.5) / 25% N(26.5,3.0²)|[25.5,35]; BMI = 17.4 + 0.18×(BFP−20) + N(0,0.9²)|[15,21] with 3%/3% tails; underbust 71.0; cup 3% zero + 29/45/20/3% classes; waist 56.5; hip 82.0; thigh 46.0; projection 2.0; leg ratio 0.475. 5000 baseline means: H≈156.5, W≈43.0, BFP≈20.2, bust≈81.9, waist≈56.9, hip≈82.6, thigh≈46.3, projection≈2.13. The optional archetype prior (`archetypes_enabled=false` by default; explicit `{ 人设 }` always works) has **9 entries**: `固有随机` 0.30 (no bias, equal to the unprioritized continuous baseline) plus 8 user types (标准均衡/凹凸有致/纤细贫乳/肉感巨乳/娇小肉感/贫乳萝莉/健康少女/运动健康) at 0.0875 each. Each archetype is a set of **generation bias ranges** (class-weight multipliers; not stored, not conditions, no profile tiers): height 6 classes, bfp 3, bust 9 + cup 9 (two-dimensional chest), hip 15, proj 3, thigh 3. After selecting an archetype, each `optional` modifier is independently rolled at 30% and its bias multiplies the base bias (标准均衡 has three independent 30% modifiers: 肉腿/贫乳/纤细); the result returns `人设` + `修饰` + canonical numbers. `extraBias` is the future “tag boosts a dimension/range” entry; `archetypeWeights` can boost/exclude a type for random sampling, and an explicit `{ 人设 }` forces one. Body judgments (“busty/tall/big hips”) are plain numeric range comparisons on `body_shape.selected.围度.胸围/罩杯差/臀围/身高`, with the default “busty” being visual bust (`围度.胸围`) and the bra dimension being `围度.罩杯差`. The reference data and range mapping live in `docs/reference/acg-female-body-reference.md` (docs-only, not game data).
_Avoid_: Adding a required visual-age field, 14-year maturity, early offsets extending the growth window, reusing the realistic adult female distributions for ACG, storing the archetype name/profile/tier, applying the ACG offsets to the vagina, ACG male/futanari in this phase, reintroducing a coarse/fine tier layer for chest/hip judgments
**Male four body features**:
The male variants of height/weight/shoulder/body-fat live in `[body_shape.male.height/weight/body_fat/shoulder]` (`sex="male"`) and share the same storage fields (`成年基准身高/体重/体脂率/肩宽`) with the female; the feature APIs dispatch by the character's `base.性别` (`heightFor/weightFor/bodyFatFor/shoulderFor`). The adult distributions: height 90% N(169.5,6.5²)|[155,184] + 6% U(110,155) + 4% U(184,275); weight 88% N(68,9²)|[52,88] + 5% U(30,52) + 7% U(88,300); shoulder 87% N(39.5,2.2²)|[34.0,44.5] cm + 6% U(29.0,34.0) + 7% U(44.5,55.0); body-fat 82% N(24,5²)|[12,35] + 9% U(4,12) + 9% U(35,55). The asymmetric tail probabilities are `low_tail_prob`/`high_tail_prob` (females keep the single `tail_prob`). 110/275/300/4/55 are stylized/stress-test generation ranges, not healthy-population statistics.
_Avoid_: Reusing the female generation/growth for males, storing separate male fields, applying the female 15/16/18 maturities to males, treating the extreme tails as normal

**Shape classification and sexual-function traits**:
Four authored body-shape parameters that are constant from birth/generation and identical in 写实/ACG: female `胸型` (`水滴型`/`圆润型`/`竹笋型`; size only changes the display name), `八字奶` (boolean, independent of the base type), `阴唇形状` (7 named types), and male penis `持久度` / `恢复力` (0–100 soft scales, default 50). Shapes live in `body_shape.形状` with a single `[body_shape.shape]` config shared by both modes; the two penis traits live in `body_shape.阴茎` beside the five initial quantities and are sampled from `[body_shape.penis.generation.traits]`. None of them has a growth channel: age factors never touch them. `applyGeneratedCircumference` generates the breast pair, `applyGeneratedVagina` the labia shape, `applyGeneratedPenis` the two traits, and `generateAcgInitials` all three shapes.
_Avoid_: Storing the size-dependent chest display name, duplicating the shape config into `[body_shape.acg]`, adding these to `growth.factors`, treating 持久度/恢复力 as base attributes or as age-scaled

**Male child growth factors**:
The male four features mature at 18 (`age_mature=18`; 0/1 skipped, birth=age 1). The factors = the child median ÷ the 18-year value for height/weight/shoulder (height: 0/1 = 0.4435, 10 = 0.8128, 13 = 0.9275, 14 = 0.9617, 15 = 0.9843, 16 = 0.9936, 17 = 0.9971, 18 = 1.0; weight: 0/1 = 0.1558, 10 = 0.5231, 13 = 0.7454, 14 = 0.8274, 15 = 0.8850, 16 = 0.9230, 17 = 0.9752, 18 = 1.0; shoulder: 0/1–6 = 0.6608, 10 = 0.7595, 13 = 0.8354, 14 = 0.8608, 15 = 0.8861, 16 = 0.9114, 17 = 0.9367, 18 = 1.0). Body-fat 0–17 uses the child mean ÷ the adult center 24 (0/1–3 = 0.7625, 10 = 1.0, 14 = 0.6875, 15 = 0.6458, 16/17 = 0.6250) and 18 = 1.0, so the child 18 15% jumps to the adult 24% (documented source difference). Child SD = adult SD × factor; the reference age-specific SDs are anchors. The child current scales by the adult center vs the 18-year mean (height −1.7%, weight +5.4%, shoulder 0, body-fat 0–17 exact).
_Avoid_: Independent male child LMS sampling, a 13/15/16-year male maturity, applying the adult absolute BMI to children, storing the 18-year value as a separate field

**Male body-composition check**:
`checkMaleComposition(h, w, bfp)` returns `ok`, `low-bmi-high-bfp` (BMI<18.5 and BFP>30), or `high-bmi-low-bfp` (BMI>30 and BFP<15). `generateMaleInitials(charId)` jointly draws height/weight/body-fat (shoulder independent), retries up to 20 times on violation, writes the four adult bases, and emits `character:changed`. Individual `generate*` calls do not enforce the joint check; females do not use it.
_Avoid_: Rejecting every individual feature by BMI/BFP, applying the male composition check to females, re-rolling the four bases per feature

**Female cavity diameter**:
The vaginal cavity (腔径) is stored and exposed as a diameter in cm, not a circumference; no ×π. This differs from the penile girth, which is stored as circumference. Content conditions use the diameter directly.
_Avoid_: Converting the vaginal cavity with π, mixing the vaginal diameter with the penile circumference

