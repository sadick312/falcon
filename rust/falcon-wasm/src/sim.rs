//! rust/falcon-wasm/src/sim.rs
//!
//! Falcon movement simulation and spatial object index.
//!
//! Zero external dependencies. Uses thread-local RefCell storage and reusable
//! buffers. No unsafe blocks are required.
//!
//! ABI conventions
//!
//! - Counts are record counts, not scalar element counts.
//! - Request input pointers before filling their corresponding buffers.
//! - Refresh JavaScript typed-array views after calls that can grow WASM memory.
//! - Object input must be sorted by ascending SID.
//! - Real object SIDs are nonnegative. Temporary placements receive -2, -3, ...
//! - Action ticks are zero-based. Actions within a tick retain input order.
//! - Placement actions use owner_sid in integer field 2 and obj_type in
//!   floating-point field 4. Their scale is the effective collision scale.
//! - Placement flags use the same low four bits as world object flags.
//!   Optional bit 4 makes floating-point field 4 a boost speed instead,
//!   with obj_type stored in flags >> 8. Placement direction defaults to zero.
//! - Knockback actions use x/y as the source, scale_or_knock as knock power,
//!   and dmg as optional damage.
//! - Damage actions use floating-point field 3.
//! - Batch candidates are appended after the other tick-zero actions.
//! - Batch outputs have strides 3 for f64 and 6 for i32 (including trap_sid).
//!
//! The supplied ABI has no movement-direction input. As in the TypeScript
//! simulate() path, exported simulations use handle_movement(..., None).
//! The internal movement implementation also supports directional movement.
//!
//! Source notes
//!
//! The available TypeScript simulator resets health to maxHealth every tick,
//! retains unique hit SIDs in insertion order, and resets clearVelocity once
//! before the simulation. Those behaviors are preserved here.
//!
//! The spatial hash follows the supplied specification. The available GitHub
//! ObjectPool version did not contain filterSimulation. The supplied later-player
//! rules are applied to every provided player. Callers can provide an empty
//! later-player slice for the local player to reproduce the older TS exclusion.
//!
//! Verification status
//!
//! Written for Rust edition 2024. Compilation, tests, differential parity and
//! benchmarks have not been executed in this read-only analysis session.

use std::cell::RefCell;

// -----------------------------------------------------------------------------
// Simulation constants
// -----------------------------------------------------------------------------

const MAP_SIZE: f64 = 14_400.0;
const SNOW_BIOME_TOP: f64 = 2_400.0;
const DESERT_TOP: f64 = MAP_SIZE - SNOW_BIOME_TOP;

const RIVER_MIN_Y: f64 = MAP_SIZE / 2.0 - 362.0;
const RIVER_MAX_Y: f64 = MAP_SIZE / 2.0 + 362.0;

const PLAYER_SPEED: f64 = 0.0016;
const SERVER_UPDATE_SPEED: f64 = 111.0;

// Precomputed JavaScript Math.pow(0.993, 111).
// Avoids a powf call in the simulation hot path.
const PLAYER_DECELERATION: f64 = 0.458_528_762_278_163_7;

const REFILTER_DIST: f64 = 300.0;
const SOLDIER_HELMET_ID: i32 = 6;

const CELL_SIZE: f64 = 128.0;
const GRID_WIDTH: usize = 32;
const GRID_MASK: i32 = 31;
const GRID_CELLS: usize = GRID_WIDTH * GRID_WIDTH;
const MASK_WORDS: usize = 32;

const FILTER_THRESHOLD: usize = 32;
const HASH_THRESHOLD: usize = 96;
const HASH_LIMIT: usize = 1024;

const FLAG_ACTIVE: i32 = 1 << 0;
const FLAG_IGNORE_COLLISION: i32 = 1 << 1;
const FLAG_TRAP: i32 = 1 << 2;
const FLAG_TELEPORT: i32 = 1 << 3;
const FLAG_PLACE_BOOST: i32 = 1 << 4;

const OPT_CLEAR_VELOCITY: u32 = 1 << 0;
const OPT_GATHER_RAW_DAMAGE: u32 = 1 << 1;

const ACTION_KNOCKBACK: i32 = 1;
const ACTION_PLACE: i32 = 2;
const ACTION_DAMAGE: i32 = 3;

// -----------------------------------------------------------------------------
// General buffer and geometry helpers
// -----------------------------------------------------------------------------

/// Grow a buffer without shrinking its initialized high-water mark.
///
/// Existing records remain intact when the caller requests a smaller count.
#[inline]
fn ensure_len<T: Copy>(buffer: &mut Vec<T>, len: usize, value: T) {
    if buffer.len() < len {
        buffer.resize(len, value);
    }
}

/// Guarantee capacity for a total number of elements.
#[inline]
fn ensure_capacity<T>(buffer: &mut Vec<T>, required: usize) {
    if buffer.capacity() < required {
        buffer.reserve(required - buffer.len());
    }
}

#[inline(always)]
fn cell_coordinate(value: f64) -> i32 {
    (value / CELL_SIZE).floor() as i32
}

#[inline(always)]
fn cell_index(x: f64, y: f64) -> usize {
    let cx = cell_coordinate(x) & GRID_MASK;
    let cy = cell_coordinate(y) & GRID_MASK;

    (cx | (cy << 5)) as usize
}

#[inline(always)]
fn direction_components(dx: f64, dy: f64, dist_sq: f64) -> (f64, f64) {
    if dist_sq == 0.0 {
        (0.0, 0.0)
    } else {
        // Match getDirComp and handleCollision exactly. Rounding each
        // division separately can trigger an extra collision on contact.
        let inv_dist = 1.0 / dist_sq.sqrt();
        (dx * inv_dist, dy * inv_dist)
    }
}

#[inline(always)]
fn movement_depth(vel_x: f64, vel_y: f64) -> usize {
    if vel_x == 0.0 && vel_y == 0.0 {
        return 1;
    }

    let dx = vel_x * SERVER_UPDATE_SPEED;
    let dy = vel_y * SERVER_UPDATE_SPEED;
    // Use hardware wasm32 f64.sqrt instead of software libm hypot.
    let speed = (dx * dx + dy * dy).sqrt();
    let steps = speed / 40.0;

    if steps >= 2.5 {
        if steps >= 3.5 { 4 } else { 3 }
    } else if steps >= 1.5 {
        2
    } else {
        1
    }
}

#[inline(always)]
fn uses_spatial_hash(count: usize) -> bool {
    count > HASH_THRESHOLD && count <= HASH_LIMIT
}

// -----------------------------------------------------------------------------
// World objects
// -----------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Default)]
struct Object {
    x: f64,
    y: f64,
    scale: f64,
    dmg: f64,
    boost_x: f64,
    boost_y: f64,

    sid: i32,
    obj_type: i32,
    owner_sid: i32,
    flags: i32,

    // Dense collision-marker index. This avoids allocating a marker array
    // proportional to the largest server SID.
    slot: usize,
}

impl Object {
    #[inline(always)]
    fn from_world(f: &[f64; 6], i: &[i32; 4], slot: usize) -> Self {
        let boost_speed = f[4];
        let (boost_x, boost_y) = if boost_speed != 0.0 {
            let dir = f[5];
            (boost_speed * dir.cos(), boost_speed * dir.sin())
        } else {
            (0.0, 0.0)
        };

        Self {
            x: f[0],
            y: f[1],
            scale: f[2],
            dmg: f[3],
            boost_x,
            boost_y,

            sid: i[0],
            obj_type: i[1],
            owner_sid: i[2],
            flags: i[3],

            slot,
        }
    }

    #[inline(always)]
    fn from_action(f: &[f64; 5], i: &[i32; 4]) -> Self {
        let flags = i[3];

        let (obj_type, boost_speed) = if flags & FLAG_PLACE_BOOST != 0 {
            (flags >> 8, f[4])
        } else {
            (f[4] as i32, 0.0)
        };

        // Placement direction defaults to zero (cos(0)=1, sin(0)=0).
        Self {
            x: f[0],
            y: f[1],
            scale: f[2],
            dmg: f[3],
            boost_x: boost_speed,
            boost_y: 0.0,

            sid: -2,
            obj_type,
            owner_sid: i[2],
            flags: flags & 0x0f,

            slot: 0,
        }
    }

    #[inline(always)]
    fn from_candidate(f: &[f64; 4], i: &[i32; 3]) -> Self {
        Self {
            x: f[0],
            y: f[1],
            scale: f[2],
            dmg: f[3],
            boost_x: 0.0,
            boost_y: 0.0,

            sid: -2,
            obj_type: i[1],
            owner_sid: i[0],
            flags: i[2],

            slot: 0,
        }
    }

    #[inline(always)]
    fn active(&self) -> bool {
        self.flags & FLAG_ACTIVE != 0
    }

    #[inline(always)]
    fn ignore_collision(&self) -> bool {
        self.flags & FLAG_IGNORE_COLLISION != 0
    }

    #[inline(always)]
    fn is_trap(&self) -> bool {
        self.flags & FLAG_TRAP != 0
    }

    #[inline(always)]
    fn is_teleport(&self) -> bool {
        self.flags & FLAG_TELEPORT != 0
    }

    #[inline(always)]
    fn inside_filter(&self, cx: f64, cy: f64, pad: f64) -> bool {
        let radius = pad + self.scale;

        (self.x - cx).abs() <= radius && (self.y - cy).abs() <= radius
    }
}

// -----------------------------------------------------------------------------
// Spatial index
// -----------------------------------------------------------------------------

struct ObjectPool {
    objects: Vec<Object>,

    heads: [i32; GRID_CELLS],
    links: Vec<i32>,

    max_scale: f64,
}

impl Default for ObjectPool {
    fn default() -> Self {
        Self {
            objects: Vec::new(),
            heads: [-1; GRID_CELLS],
            links: Vec::new(),
            max_scale: 0.0,
        }
    }
}

impl ObjectPool {
    #[inline]
    fn prepare(&mut self, count: usize) {
        ensure_capacity(&mut self.objects, count);
        ensure_len(&mut self.links, count, -1);
    }

    fn sync(
        &mut self,
        object_f64: &[[f64; 6]],
        object_i32: &[[i32; 4]],
    ) {
        let count = object_f64.len();

        debug_assert_eq!(count, object_i32.len());

        self.prepare(count);

        self.objects.clear();
        let use_hash = uses_spatial_hash(count);
        if use_hash {
            self.heads.fill(-1);
        }
        self.max_scale = 0.0;

        let mut previous_sid = 0;
        let mut previous_slot = 0;

        for (index, (f, i)) in object_f64.iter().zip(object_i32).enumerate() {
            // Sorted duplicate SIDs, if present, share a collision marker.
            let slot = if index != 0 && i[0] == previous_sid {
                previous_slot
            } else {
                index
            };

            let object = Object::from_world(f, i, slot);

            previous_sid = object.sid;
            previous_slot = slot;

            if use_hash {
                self.max_scale = self.max_scale.max(object.scale);

                let cell = cell_index(object.x, object.y);

                self.links[index] = self.heads[cell];
                self.heads[cell] = index as i32;
            }

            self.objects.push(object);
        }
    }

    #[inline(always)]
    fn len(&self) -> usize {
        self.objects.len()
    }

    /// Select possible collisions in ascending input index order.
    ///
    /// For hash-sized worlds, the linked lists are traversed in arbitrary
    /// cell order. The bitmask restores the original SID order without sorting.
    fn filter_simulation(
        &self,
        cx: f64,
        cy: f64,
        victim_scale: f64,
        ignore_sid: i32,
        filter: &mut SpatialFilter,
    ) {
        let count = self.objects.len();
        let pad = REFILTER_DIST + victim_scale + 2.0;

        filter.entries.clear();

        filter.cx = cx;
        filter.cy = cy;
        filter.scale = victim_scale;
        filter.ignore_sid = ignore_sid;
        filter.valid = true;

        if !uses_spatial_hash(count) {
            for (index, object) in self.objects.iter().enumerate() {
                if object.sid != ignore_sid && object.active() && object.inside_filter(cx, cy, pad) {
                    let max_scale = victim_scale + object.scale + 1.0;
                    filter.entries.push(FilteredObject {
                        x: object.x,
                        y: object.y,
                        max_scale_sq: max_scale * max_scale,
                        world_index: index as u32,
                    });
                }
            }

            return;
        }

        let mut selected = [0_u32; MASK_WORDS];

        // max_scale expands the center-cell search enough to include objects
        // whose collision circles extend into the filtering rectangle.
        let radius = pad + self.max_scale;

        // A tiny outward margin makes the cell lookup conservative at
        // floating-point boundaries. Exact filtering is still performed below.
        let margin = radius.abs().max(cx.abs()).max(cy.abs()).max(1.0)
            * (8.0 * f64::EPSILON);

        let min_x = cell_coordinate(cx - radius - margin);
        let max_x = cell_coordinate(cx + radius + margin);
        let min_y = cell_coordinate(cy - radius - margin);
        let max_y = cell_coordinate(cy + radius + margin);

        // The hash wraps every 32 cells. Visiting more than 32 consecutive
        // cells on either axis would revisit the same buckets.
        let width = (i64::from(max_x) - i64::from(min_x) + 1)
            .clamp(0, GRID_WIDTH as i64) as usize;

        let height = (i64::from(max_y) - i64::from(min_y) + 1)
            .clamp(0, GRID_WIDTH as i64) as usize;

        for row in 0..height {
            let hy = min_y.wrapping_add(row as i32) & GRID_MASK;
            let row_base = (hy << 5) as usize;

            for column in 0..width {
                let hx = min_x.wrapping_add(column as i32) & GRID_MASK;
                let cell = row_base | hx as usize;

                let mut link = self.heads[cell];

                while link >= 0 {
                    let index = link as usize;
                    let object = &self.objects[index];

                    if object.sid != ignore_sid && object.active() && object.inside_filter(cx, cy, pad) {
                        selected[index >> 5] |= 1_u32 << (index & 31);
                    }

                    link = self.links[index];
                }
            }
        }

        let word_count = count.div_ceil(32);

        for (word_index, &word) in selected[..word_count].iter().enumerate() {
            let mut bits = word;

            while bits != 0 {
                let bit = bits.trailing_zeros() as usize;
                let index = (word_index << 5) + bit;
                let object = &self.objects[index];
                let max_scale = victim_scale + object.scale + 1.0;

                filter.entries.push(FilteredObject {
                    x: object.x,
                    y: object.y,
                    max_scale_sq: max_scale * max_scale,
                    world_index: index as u32,
                });

                bits &= bits - 1;
            }
        }
    }
}

/// Compact 32-byte hot entry for collision rejection (~3x smaller than copying Object).
#[derive(Clone, Copy)]
struct FilteredObject {
    x: f64,
    y: f64,
    max_scale_sq: f64,
    world_index: u32,
}

#[derive(Default)]
struct SpatialFilter {
    entries: Vec<FilteredObject>,
    cx: f64,
    cy: f64,
    // Inputs that change which objects an entry list contains. Any filter
    // built for the same world, victim scale and ignored SID is a correct
    // superset for every victim position within REFILTER_DIST of (cx, cy),
    // and entries keep ascending world order, so it can be reused across
    // simulations (sim_sync_objects invalidates it on world changes).
    scale: f64,
    ignore_sid: i32,
    valid: bool,
}

impl SpatialFilter {
    #[inline(always)]
    fn outside_box(&self, x: f64, y: f64) -> bool {
        (x - self.cx).abs() > REFILTER_DIST
            || (y - self.cy).abs() > REFILTER_DIST
    }

    #[inline(always)]
    fn invalidate(&mut self) {
        self.valid = false;
    }

    #[inline(always)]
    fn retain_if_compatible(&mut self, scale: f64, ignore_sid: i32) {
        if self.scale != scale || self.ignore_sid != ignore_sid {
            self.valid = false;
        }
    }
}

// -----------------------------------------------------------------------------
// Victim state
// -----------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Default)]
struct Victim {
    x: f64,
    y: f64,

    vel_x: f64,
    vel_y: f64,

    scale: f64,
    health: f64,
    max_health: f64,

    slow_mult: f64,
    spike_damages: f64,

    move_spd_mult: f64,
    snow_mult: f64,

    sid: i32,
    skin_index: i32,

    lock_move: bool,
    is_me: bool,
    water_immune: bool,
}

impl Victim {
    #[inline]
    fn from_abi(f: &[f64; 11], i: &[i32; 5]) -> Self {
        Self {
            x: f[0],
            y: f[1],

            vel_x: f[2],
            vel_y: f[3],

            scale: f[4],
            health: f[5],
            max_health: f[6],

            slow_mult: f[7],
            spike_damages: f[8],

            move_spd_mult: f[9],
            snow_mult: f[10],

            sid: i[0],
            skin_index: i[1],

            lock_move: i[2] != 0,
            is_me: i[3] != 0,
            water_immune: i[4] != 0,
        }
    }

    #[inline(always)]
    fn clear_velocity(&mut self) {
        self.vel_x = 0.0;
        self.vel_y = 0.0;
    }

    #[inline(always)]
    fn post_tick(&mut self) {
        if self.vel_x != 0.0 {
            self.vel_x *= PLAYER_DECELERATION;

            if self.vel_x.abs() <= 0.01 {
                self.vel_x = 0.0;
            }
        }

        if self.vel_y != 0.0 {
            self.vel_y *= PLAYER_DECELERATION;

            if self.vel_y.abs() <= 0.01 {
                self.vel_y = 0.0;
            }
        }

        let scale = self.scale;

        if self.x - scale < 0.0 {
            self.x = scale;
        } else if self.x + scale > MAP_SIZE {
            self.x = MAP_SIZE - scale;
        }

        if self.y - scale < 0.0 {
            self.y = scale;
        } else if self.y + scale > MAP_SIZE {
            self.y = MAP_SIZE - scale;
        }
    }
}

// -----------------------------------------------------------------------------
// Results
// -----------------------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
struct SimulationResult {
    total_damage: f64,

    spikes_hit: i32,

    trapped: bool,
    pit_trapped: bool,
    teleported: bool,
    one_ticked: bool,

    trap_sid: i32,
}

impl Default for SimulationResult {
    #[inline(always)]
    fn default() -> Self {
        Self {
            total_damage: 0.0,

            spikes_hit: 0,

            trapped: false,
            pit_trapped: false,
            teleported: false,
            one_ticked: false,

            trap_sid: -1,
        }
    }
}

#[derive(Clone, Copy, Debug)]
struct Outcome {
    victim: Victim,
    result: SimulationResult,
}

impl Outcome {
    #[inline(always)]
    fn single_f64(&self) -> [f64; 8] {
        [
            self.victim.x,
            self.victim.y,
            self.result.total_damage,
            self.victim.vel_x,
            self.victim.vel_y,
            self.victim.health,
            self.victim.spike_damages,
            self.victim.slow_mult,
        ]
    }

    #[inline(always)]
    fn single_i32(&self, hit_count: usize) -> [i32; 9] {
        [
            self.result.spikes_hit,
            self.result.trapped as i32,
            self.result.pit_trapped as i32,
            self.result.teleported as i32,
            self.result.one_ticked as i32,
            self.result.trap_sid,
            hit_count as i32,
            self.victim.skin_index,
            self.victim.lock_move as i32,
        ]
    }

    #[inline(always)]
    fn batch_f64(&self) -> [f64; 3] {
        [
            self.result.total_damage,
            self.victim.x,
            self.victim.y,
        ]
    }

    #[inline(always)]
    fn batch_i32(&self) -> [i32; 6] {
        [
            self.result.spikes_hit,
            self.result.trapped as i32,
            self.result.pit_trapped as i32,
            self.result.teleported as i32,
            self.result.one_ticked as i32,
            self.result.trap_sid,
        ]
    }
}

struct SimulationStart {
    outcome: Outcome,
    first_pending: usize,
    placement_count: usize,
}

#[derive(Clone, Copy)]
struct Contact {
    dx: f64,
    dy: f64,
    dist_sq: f64,
    total_scale: f64,
}

#[derive(Clone, Copy)]
struct RunArgs {
    ticks: i32,
    team_count: usize,
    later_count: usize,
    action_count: usize,
    ignore_obj_sid: i32,
    opt_flags: u32,
}

// -----------------------------------------------------------------------------
// Collision generations and reusable scratch buffers
// -----------------------------------------------------------------------------

#[derive(Clone, Copy, Default)]
struct CollisionStamp {
    // Deduplicate damaging collisions within a single tick.
    collision_generation: u32,

    // Deduplicate the result's hit SID list across the whole simulation.
    hit_generation: u32,
}

#[derive(Default)]
struct CollisionTracker {
    stamps: Vec<CollisionStamp>,

    collision_marker: u32,
    hit_marker: u32,

    hit_sids: Vec<i32>,
    collect_hits: bool,
}

impl CollisionTracker {
    #[inline]
    fn prepare(&mut self, slots: usize) {
        ensure_len(&mut self.stamps, slots, CollisionStamp::default());
        ensure_capacity(&mut self.hit_sids, slots);
    }

    #[inline]
    fn begin_simulation(&mut self, collect_hits: bool) {
        self.collect_hits = collect_hits;

        if !collect_hits {
            return;
        }

        self.hit_sids.clear();

        self.hit_marker = self.hit_marker.wrapping_add(1);

        if self.hit_marker == 0 {
            // Reached only after 2^32 recorded simulations.
            for stamp in &mut self.stamps {
                stamp.hit_generation = 0;
            }

            self.hit_marker = 1;
        }
    }

    #[inline]
    fn clear_collision_map(&mut self) {
        self.collision_marker = self.collision_marker.wrapping_add(1);

        if self.collision_marker == 0 {
            // The regular path advances a counter without clearing memory.
            for stamp in &mut self.stamps {
                stamp.collision_generation = 0;
            }

            self.collision_marker = 1;
        }
    }

    #[inline(always)]
    fn has_already_collided(&self, slot: usize) -> bool {
        self.stamps[slot].collision_generation == self.collision_marker
    }

    #[inline(always)]
    fn mark_collision(&mut self, slot: usize) {
        self.stamps[slot].collision_generation = self.collision_marker;
    }

    #[inline(always)]
    fn record_hit(&mut self, object: &Object) {
        let stamp = &mut self.stamps[object.slot];

        if stamp.hit_generation != self.hit_marker {
            stamp.hit_generation = self.hit_marker;
            self.hit_sids.push(object.sid);
        }
    }
}

#[derive(Default)]
struct Scratch {
    filter: SpatialFilter,
    temporary: Vec<Object>,
    collisions: CollisionTracker,
}

impl Scratch {
    #[inline]
    fn prepare(&mut self, world_count: usize, action_count: usize) {
        // At most one temporary object per action, plus a batch candidate.
        let temporary_count = action_count + 1;
        let slot_count = world_count + temporary_count;

        ensure_capacity(&mut self.filter.entries, world_count);
        ensure_capacity(&mut self.temporary, temporary_count);

        self.collisions.prepare(slot_count);
    }

    #[inline(always)]
    fn begin_simulation(&mut self, collect_hits: bool) {
        self.temporary.clear();
        self.collisions.begin_simulation(collect_hits);
    }

    #[inline(always)]
    fn place_object(&mut self, mut object: Object, world_count: usize) {
        let index = self.temporary.len();

        object.sid = -(index as i32) - 2;
        object.slot = world_count + index;

        self.temporary.push(object);
    }
}

// -----------------------------------------------------------------------------
// Simulation configuration
// -----------------------------------------------------------------------------

struct Scenario<'a> {
    world: &'a ObjectPool,

    initial: Victim,

    team_sids: &'a [i32],
    later_players: &'a [[f64; 2]],

    actions_f64: &'a [[f64; 5]],
    actions_i32: &'a [[i32; 4]],

    ticks: i32,
    ignore_obj_sid: i32,

    clear_velocity: bool,
    gather_raw_damage: bool,
}

impl Scenario<'_> {
    #[inline(always)]
    fn is_enemy(&self, owner_sid: i32) -> bool {
        owner_sid != self.initial.sid && !self.team_sids.contains(&owner_sid)
    }

    #[inline(always)]
    fn damage_victim(
        &self,
        victim: &mut Victim,
        raw: f64,
        result: &mut SimulationResult,
    ) {
        let damage = if victim.skin_index == SOLDIER_HELMET_ID {
            raw * 0.75
        } else {
            raw
        };

        victim.health -= damage;

        result.total_damage += if self.gather_raw_damage {
            raw
        } else {
            damage
        };
    }

    // -------------------------------------------------------------------------
    // Actions
    // -------------------------------------------------------------------------

    #[inline]
    fn resolve_actions(
        &self,
        tick: i32,
        victim: &mut Victim,
        result: &mut SimulationResult,
        scratch: &mut Scratch,
        first_pending: &mut usize,
    ) {
        let count = self.actions_i32.len();

        if *first_pending >= count {
            return;
        }

        let mut next_pending = count;

        // Preserve the input order even if the host supplies unsorted ticks.
        // Completed action prefixes are skipped on subsequent ticks.
        for index in *first_pending..count {
            let integers = &self.actions_i32[index];
            let action_tick = integers[0];

            if action_tick > tick {
                if next_pending == count {
                    next_pending = index;
                }

                continue;
            }

            if action_tick != tick {
                continue;
            }

            let floats = &self.actions_f64[index];

            match integers[1] {
                ACTION_KNOCKBACK => {
                    let dx = victim.x - floats[0];
                    let dy = victim.y - floats[1];

                    let dist_sq = dx * dx + dy * dy;
                    let (dir_x, dir_y) = direction_components(dx, dy, dist_sq);

                    let knock_power = floats[2];

                    victim.vel_x += dir_x * knock_power;
                    victim.vel_y += dir_y * knock_power;

                    if floats[3] != 0.0 {
                        self.damage_victim(victim, floats[3], result);
                    }
                }

                ACTION_PLACE => {
                    let object = Object::from_action(floats, integers);

                    scratch.place_object(object, self.world.len());
                }

                ACTION_DAMAGE => {
                    self.damage_victim(victim, floats[3], result);
                }

                // Unknown kinds, including zero, are disabled actions.
                _ => {}
            }
        }

        *first_pending = next_pending;
    }

    // -------------------------------------------------------------------------
    // Collision handling
    // -------------------------------------------------------------------------

    #[inline]
    fn handle_collision(
        &self,
        victim: &mut Victim,
        object: &Object,
        t_mlt: f64,
        result: &mut SimulationResult,
        collisions: &mut CollisionTracker,
    ) -> bool {
        if object.sid == self.ignore_obj_sid || !object.active() {
            return false;
        }

        let dx = victim.x - object.x;
        let dy = victim.y - object.y;

        let total_scale = victim.scale + object.scale;
        let max_scale = total_scale + 1.0;

        let dist_sq = dx * dx + dy * dy;

        if dist_sq > max_scale * max_scale {
            return false;
        }

        self.handle_collision_near(
            victim,
            object,
            Contact {
                dx,
                dy,
                dist_sq,
                total_scale,
            },
            t_mlt,
            result,
            collisions,
        )
    }

    #[inline]
    fn handle_collision_near(
        &self,
        victim: &mut Victim,
        object: &Object,
        contact: Contact,
        t_mlt: f64,
        result: &mut SimulationResult,
        collisions: &mut CollisionTracker,
    ) -> bool {
        let Contact {
            dx,
            dy,
            dist_sq,
            total_scale,
        } = contact;

        let is_cactus = object.obj_type == 1 && object.y >= DESERT_TOP;
        let is_trap = object.is_trap();
        // Ownership matters only for damaging objects and traps.
        let is_enemy =
            (is_trap || object.dmg != 0.0) && self.is_enemy(object.owner_sid);

        let is_dangerous = is_cactus || (object.dmg != 0.0 && is_enemy);

        let scale_padding = if victim.is_me && is_dangerous {
            1.0
        } else if !victim.is_me && (is_trap || is_dangerous) {
            0.5
        } else {
            0.0
        };

        let total_effective_scale = total_scale + scale_padding;

        if dist_sq > total_effective_scale * total_effective_scale {
            return false;
        }

        let mut moved = false;

        if !object.ignore_collision() {
            let (dir_x, dir_y) = direction_components(dx, dy, dist_sq);

            victim.x = object.x + total_scale * dir_x;
            victim.y = object.y + total_scale * dir_y;
            moved = true;

            victim.vel_x *= 0.75;
            victim.vel_y *= 0.75;

            if is_dangerous && !collisions.has_already_collided(object.slot) {
                let raw = if object.dmg != 0.0 {
                    object.dmg
                } else {
                    35.0
                };

                self.damage_victim(victim, raw, result);

                victim.vel_x += 1.5 * dir_x;
                victim.vel_y += 1.5 * dir_y;

                victim.spike_damages += raw;
                result.spikes_hit += 1;

                if collisions.collect_hits {
                    collisions.record_hit(object);
                }
            }
        } else if is_enemy && is_trap {
            victim.lock_move = true;

            result.trapped = true;
            result.trap_sid = object.sid;
        } else if object.is_teleport() {
            result.teleported = true;
        } else if object.boost_x != 0.0 || object.boost_y != 0.0 {
            victim.vel_x += t_mlt * object.boost_x;
            victim.vel_y += t_mlt * object.boost_y;
        }

        collisions.mark_collision(object.slot);
        moved
    }

    #[inline]
    fn collide_world(
        &self,
        victim: &mut Victim,
        t_mlt: f64,
        result: &mut SimulationResult,
        filter: &mut SpatialFilter,
        collisions: &mut CollisionTracker,
    ) {
        let objects = &self.world.objects;

        if objects.len() <= FILTER_THRESHOLD {
            for object in objects {
                self.handle_collision(
                    victim,
                    object,
                    t_mlt,
                    result,
                    collisions,
                );
            }

            return;
        }

        if !filter.valid || filter.outside_box(victim.x, victim.y) {
            self.world.filter_simulation(
                victim.x,
                victim.y,
                victim.scale,
                self.ignore_obj_sid,
                filter,
            );
        }

        let mut vx = victim.x;
        let mut vy = victim.y;

        for entry in &filter.entries {
            let dx = vx - entry.x;
            let dy = vy - entry.y;
            let dist_sq = dx * dx + dy * dy;

            if dist_sq <= entry.max_scale_sq {
                let world_idx = entry.world_index as usize;
                let object = &objects[world_idx];
                let moved = self.handle_collision_near(
                    victim,
                    object,
                    Contact {
                        dx,
                        dy,
                        dist_sq,
                        total_scale: victim.scale + object.scale,
                    },
                    t_mlt,
                    result,
                    collisions,
                );

                if moved {
                    vx = victim.x;
                    vy = victim.y;

                    // Only check box exit when a solid collision actually moved the victim.
                    if filter.outside_box(vx, vy) {
                        let resume = world_idx + 1;
                        filter.invalidate();

                        for obj in &objects[resume..] {
                            self.handle_collision(
                                victim,
                                obj,
                                t_mlt,
                                result,
                                collisions,
                            );
                        }

                        return;
                    }
                }
            }
        }
    }

    #[inline]
    fn collide_temporary(
        &self,
        victim: &mut Victim,
        t_mlt: f64,
        result: &mut SimulationResult,
        temporary: &[Object],
        collisions: &mut CollisionTracker,
    ) {
        for object in temporary {
            self.handle_collision(
                victim,
                object,
                t_mlt,
                result,
                collisions,
            );
        }
    }

    // -------------------------------------------------------------------------
    // Movement
    // -------------------------------------------------------------------------

    #[inline]
    fn handle_movement(
        &self,
        victim: &mut Victim,
        move_dir: Option<f64>,
        current_spike_hits: i32,
        result: &mut SimulationResult,
    ) {
        if victim.slow_mult < 1.0 {
            victim.slow_mult = (victim.slow_mult + 0.0888).min(1.0);
        }

        if victim.lock_move {
            victim.clear_velocity();

            if current_spike_hits != result.spikes_hit {
                result.pit_trapped = true;
            }

            return;
        }

        result.trapped = false;
        result.pit_trapped = false;
        result.trap_sid = -1;

        let is_on_river = victim.y >= RIVER_MIN_Y && victim.y <= RIVER_MAX_Y;

        let mut speed_mult = victim.move_spd_mult * victim.slow_mult;

        if is_on_river {
            if victim.water_immune {
                speed_mult *= 0.75;
                victim.vel_x += 0.0011 * 0.4 * SERVER_UPDATE_SPEED;
            } else {
                speed_mult *= 0.33;
                victim.vel_x += 0.0011 * SERVER_UPDATE_SPEED;
            }
        }

        let Some(direction) = move_dir else {
            return;
        };

        let snow_mult = if victim.y <= SNOW_BIOME_TOP {
            victim.snow_mult
        } else {
            1.0
        };

        let speed_magnitude =
            PLAYER_SPEED * speed_mult * snow_mult * SERVER_UPDATE_SPEED;

        victim.vel_x += direction.cos() * speed_magnitude;
        victim.vel_y += direction.sin() * speed_magnitude;
    }

    #[inline]
    fn collide_later_players(&self, victim: &mut Victim) {
        for &[other_x, other_y] in self.later_players {
            let dx = victim.x - other_x;
            let dy = victim.y - other_y;

            if dx.abs() > 70.0 || dy.abs() > 70.0 {
                continue;
            }

            let dist_sq = dx * dx + dy * dy;

            if dist_sq > 0.0 && dist_sq < 4_900.0 {
                let factor = 0.5 * (70.0 / dist_sq.sqrt() - 1.0);

                victim.x += dx * factor;
                victim.y += dy * factor;
            }
        }
    }

    // -------------------------------------------------------------------------
    // Shared single and batch simulation kernel
    // -------------------------------------------------------------------------

    #[inline]
    fn prepare_start(
        &self,
        scratch: &mut Scratch,
        collect_hits: bool,
    ) -> SimulationStart {
        let mut victim = self.initial;
        let mut result = SimulationResult::default();

        scratch.begin_simulation(collect_hits);

        let mut first_pending = 0;

        if self.ticks <= 0 {
            // The TypeScript empty SimulationResult has position (0, 0).
            // Velocity and health are ABI extensions and retain input values.
            victim.x = 0.0;
            victim.y = 0.0;
        } else {
            if self.clear_velocity {
                victim.clear_velocity();
            }

            victim.health = victim.max_health;

            self.resolve_actions(
                0,
                &mut victim,
                &mut result,
                scratch,
                &mut first_pending,
            );
        }

        SimulationStart {
            outcome: Outcome { victim, result },
            first_pending,
            placement_count: scratch.temporary.len(),
        }
    }

    #[inline(never)]
    fn simulate(
        &self,
        scratch: &mut Scratch,
        start: &SimulationStart,
        candidate: Option<Object>,
    ) -> Outcome {
        let Outcome {
            mut victim,
            mut result,
        } = start.outcome;

        if self.ticks <= 0 {
            return Outcome { victim, result };
        }

        let mut first_pending = start.first_pending;

        // Remove the previous candidate and any later-tick placements.
        // Shared tick-zero placements remain unchanged.
        scratch.temporary.truncate(start.placement_count);

        if let Some(object) = candidate {
            scratch.place_object(object, self.world.len());
        }

        let mut current_spike_hits = 0;

        // The same filter can be reused across batch candidates while the
        // victim remains inside its covered region. All candidates share the
        // same world and victim scale.
        for tick in 0..self.ticks {
            // Tick zero was already initialized by prepare_start.
            if tick != 0 {
                victim.health = victim.max_health;

                self.resolve_actions(
                    tick,
                    &mut victim,
                    &mut result,
                    scratch,
                    &mut first_pending,
                );
            }

            result.pit_trapped = false;

            self.handle_movement(
                &mut victim,
                None,
                current_spike_hits,
                &mut result,
            );

            let depth = movement_depth(victim.vel_x, victim.vel_y);
            let t_mlt = 1.0 / depth as f64;

            victim.lock_move = false;
            current_spike_hits = result.spikes_hit;

            scratch.collisions.clear_collision_map();

            for _ in 0..depth {
                if victim.vel_x != 0.0 {
                    victim.x += victim.vel_x * t_mlt * SERVER_UPDATE_SPEED;
                }

                if victim.vel_y != 0.0 {
                    victim.y += victim.vel_y * t_mlt * SERVER_UPDATE_SPEED;
                }

                self.collide_world(
                    &mut victim,
                    t_mlt,
                    &mut result,
                    &mut scratch.filter,
                    &mut scratch.collisions,
                );

                self.collide_temporary(
                    &mut victim,
                    t_mlt,
                    &mut result,
                    &scratch.temporary,
                    &mut scratch.collisions,
                );
            }

            self.collide_later_players(&mut victim);

            if victim.health <= 0.0 || result.teleported {
                if victim.health <= 0.0 {
                    result.one_ticked = true;
                }

                break;
            }

            victim.skin_index = SOLDIER_HELMET_ID;
            // TS re-reads hatMap(skinIndex).watrImm every tick; the Soldier
            // Helmet is not water immune, so immunity only applies to tick 0.
            victim.water_immune = false;
            victim.post_tick();
        }

        Outcome { victim, result }
    }

    /// Mirrors MovementPhysicsSimulator.simTick(): one tick with an optional
    /// movement direction, no actions, no health reset, no temporaries.
    fn simulate_tick(&self, scratch: &mut Scratch, move_dir: Option<f64>) -> Victim {
        scratch
            .filter
            .retain_if_compatible(self.initial.scale, self.ignore_obj_sid);
        scratch.begin_simulation(false);

        let mut victim = self.initial;
        let mut result = SimulationResult::default();

        if self.clear_velocity {
            victim.clear_velocity();
        }

        self.handle_movement(&mut victim, move_dir, 0, &mut result);

        let depth = movement_depth(victim.vel_x, victim.vel_y);
        let t_mlt = 1.0 / depth as f64;

        victim.lock_move = false;
        scratch.collisions.clear_collision_map();

        for _ in 0..depth {
            if victim.vel_x != 0.0 {
                victim.x += victim.vel_x * t_mlt * SERVER_UPDATE_SPEED;
            }

            if victim.vel_y != 0.0 {
                victim.y += victim.vel_y * t_mlt * SERVER_UPDATE_SPEED;
            }

            self.collide_world(
                &mut victim,
                t_mlt,
                &mut result,
                &mut scratch.filter,
                &mut scratch.collisions,
            );
        }

        self.collide_later_players(&mut victim);
        victim.post_tick();

        victim
    }

    #[inline]
    fn simulate_single(&self, scratch: &mut Scratch) -> Outcome {
        scratch
            .filter
            .retain_if_compatible(self.initial.scale, self.ignore_obj_sid);

        let start = self.prepare_start(scratch, true);

        self.simulate(scratch, &start, None)
    }

    fn simulate_batch(
        &self,
        scratch: &mut Scratch,
        candidates_f64: &[[f64; 4]],
        candidates_i32: &[[i32; 3]],
        output_f64: &mut [[f64; 3]],
        output_i32: &mut [[i32; 6]],
    ) {
        debug_assert_eq!(candidates_f64.len(), candidates_i32.len());
        debug_assert_eq!(candidates_f64.len(), output_f64.len());
        debug_assert_eq!(candidates_f64.len(), output_i32.len());

        scratch
            .filter
            .retain_if_compatible(self.initial.scale, self.ignore_obj_sid);

        if candidates_f64.is_empty() {
            return;
        }

        let start = self.prepare_start(scratch, false);

        let candidates = candidates_f64.iter().zip(candidates_i32);
        let outputs = output_f64.iter_mut().zip(output_i32);

        for ((f, i), (out_f, out_i)) in candidates.zip(outputs) {
            let candidate = Object::from_candidate(f, i);

            let outcome = self.simulate(scratch, &start, Some(candidate));

            *out_f = outcome.batch_f64();
            *out_i = outcome.batch_i32();
        }
    }
}

// -----------------------------------------------------------------------------
// Linear-memory storage
// -----------------------------------------------------------------------------

#[derive(Default)]
struct Inputs {
    object_f64: Vec<[f64; 6]>,
    object_i32: Vec<[i32; 4]>,

    team_sids: Vec<i32>,
    later_players: Vec<[f64; 2]>,

    victim_f64: [f64; 11],
    victim_i32: [i32; 5],

    actions_f64: Vec<[f64; 5]>,
    actions_i32: Vec<[i32; 4]>,

    batch_f64: Vec<[f64; 4]>,
    batch_i32: Vec<[i32; 3]>,

    // Incremental world updates: (world index, flags) and new direction.
    patch_i32: Vec<[i32; 2]>,
    patch_f64: Vec<f64>,
}

impl Inputs {
    #[inline]
    fn scenario<'a>(
        &'a self,
        world: &'a ObjectPool,
        args: RunArgs,
    ) -> Scenario<'a> {
        let team_count = args.team_count.min(self.team_sids.len());
        let later_count = args.later_count.min(self.later_players.len());

        let action_count = args
            .action_count
            .min(self.actions_f64.len())
            .min(self.actions_i32.len());

        Scenario {
            world,

            initial: Victim::from_abi(&self.victim_f64, &self.victim_i32),

            team_sids: &self.team_sids[..team_count],
            later_players: &self.later_players[..later_count],

            actions_f64: &self.actions_f64[..action_count],
            actions_i32: &self.actions_i32[..action_count],

            ticks: args.ticks,
            ignore_obj_sid: args.ignore_obj_sid,

            clear_velocity: args.opt_flags & OPT_CLEAR_VELOCITY != 0,
            gather_raw_damage: args.opt_flags & OPT_GATHER_RAW_DAMAGE != 0,
        }
    }
}

#[derive(Default)]
struct Outputs {
    // x, y, vel_x, vel_y, health, spike_damages, slow_mult, lock_move
    tick_f64: [f64; 8],
    single_f64: [f64; 8],
    single_i32: [i32; 9],

    batch_f64: Vec<[f64; 3]>,
    batch_i32: Vec<[i32; 6]>,
}

#[derive(Default)]
struct SimulationState {
    inputs: Inputs,
    outputs: Outputs,

    world: ObjectPool,
    scratch: Scratch,
}

impl SimulationState {
    /// Reserve simulation storage during the host's input-buffer setup.
    ///
    /// Repeated synchronization and simulation at or below these high-water
    /// marks perform no heap allocations.
    #[inline]
    fn prepare_workspace(&mut self) {
        let world_count = self
            .inputs
            .object_f64
            .len()
            .max(self.inputs.object_i32.len())
            .max(self.world.len());

        let action_count = self
            .inputs
            .actions_f64
            .len()
            .max(self.inputs.actions_i32.len());

        self.world.prepare(world_count);
        self.scratch.prepare(world_count, action_count);
    }

    #[inline]
    fn prepare_batch(&mut self, count: usize) {
        ensure_len(&mut self.outputs.batch_f64, count, [0.0; 3]);
        ensure_len(&mut self.outputs.batch_i32, count, [0; 6]);

        self.prepare_workspace();
    }

    #[inline]
    fn sync_objects(&mut self, count: usize) {
        let count = count
            .min(self.inputs.object_f64.len())
            .min(self.inputs.object_i32.len());

        self.world.sync(
            &self.inputs.object_f64[..count],
            &self.inputs.object_i32[..count],
        );

        self.scratch.filter.invalidate();
    }

    #[inline]
    fn run(&mut self, args: RunArgs) -> usize {
        let scenario = self.inputs.scenario(&self.world, args);

        let outcome = scenario.simulate_single(&mut self.scratch);
        let hit_count = self.scratch.collisions.hit_sids.len();

        self.outputs.single_f64 = outcome.single_f64();
        self.outputs.single_i32 = outcome.single_i32(hit_count);

        hit_count
    }

    /// Applies flag/direction changes to already-synced objects without a
    /// full resync. Positions, scales and SIDs must be unchanged, so the
    /// spatial hash stays valid; only the filter is invalidated.
    fn patch_objects(&mut self, count: usize) {
        let count = count
            .min(self.inputs.patch_i32.len())
            .min(self.inputs.patch_f64.len());
        let len = self
            .world
            .objects
            .len()
            .min(self.inputs.object_f64.len())
            .min(self.inputs.object_i32.len());

        for k in 0..count {
            let [index, flags] = self.inputs.patch_i32[k];
            let Ok(index) = usize::try_from(index) else {
                continue;
            };
            if index >= len {
                continue;
            }

            self.inputs.object_i32[index][3] = flags;
            self.inputs.object_f64[index][5] = self.inputs.patch_f64[k];

            let slot = self.world.objects[index].slot;
            self.world.objects[index] = Object::from_world(
                &self.inputs.object_f64[index],
                &self.inputs.object_i32[index],
                slot,
            );
        }

        if count > 0 {
            self.scratch.filter.invalidate();
        }
    }

    #[inline]
    fn run_tick(&mut self, args: RunArgs, move_dir: Option<f64>) {
        let scenario = self.inputs.scenario(&self.world, args);
        let v = scenario.simulate_tick(&mut self.scratch, move_dir);

        self.outputs.tick_f64 = [
            v.x,
            v.y,
            v.vel_x,
            v.vel_y,
            v.health,
            v.spike_damages,
            v.slow_mult,
            if v.lock_move { 1.0 } else { 0.0 },
        ];
    }

    #[inline]
    fn run_batch(&mut self, batch_count: usize, args: RunArgs) {
        let count = batch_count
            .min(self.inputs.batch_f64.len())
            .min(self.inputs.batch_i32.len())
            .min(self.outputs.batch_f64.len())
            .min(self.outputs.batch_i32.len());

        let scenario = self.inputs.scenario(&self.world, args);

        scenario.simulate_batch(
            &mut self.scratch,
            &self.inputs.batch_f64[..count],
            &self.inputs.batch_i32[..count],
            &mut self.outputs.batch_f64[..count],
            &mut self.outputs.batch_i32[..count],
        );
    }
}

thread_local! {
    static SIM_STATE: RefCell<SimulationState> =
        RefCell::new(SimulationState::default());
}

// -----------------------------------------------------------------------------
// Exported object ABI
// -----------------------------------------------------------------------------

/// Input stride 6:
/// x, y, scale, dmg, boost_speed, dir.
#[unsafe(no_mangle)]
pub extern "C" fn sim_obj_f64_ptr(count: usize) -> *mut f64 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();

        ensure_len(&mut state.inputs.object_f64, count, [0.0; 6]);
        state.prepare_workspace();

        state.inputs.object_f64.as_mut_ptr().cast::<f64>()
    })
}

/// Input stride 4:
/// sid, obj_type, owner_sid, flags.
#[unsafe(no_mangle)]
pub extern "C" fn sim_obj_i32_ptr(count: usize) -> *mut i32 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();

        ensure_len(&mut state.inputs.object_i32, count, [0; 4]);
        state.prepare_workspace();

        state.inputs.object_i32.as_mut_ptr().cast::<i32>()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_sync_objects(count: usize) {
    SIM_STATE.with(|cell| {
        cell.borrow_mut().sync_objects(count);
    });
}

// -----------------------------------------------------------------------------
// Exported victim and context ABI
// -----------------------------------------------------------------------------

#[unsafe(no_mangle)]
pub extern "C" fn sim_team_ptr(count: usize) -> *mut i32 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();

        ensure_len(&mut state.inputs.team_sids, count, 0);

        state.inputs.team_sids.as_mut_ptr()
    })
}

/// Input stride 2: x, y.
#[unsafe(no_mangle)]
pub extern "C" fn sim_later_players_ptr(count: usize) -> *mut f64 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();

        ensure_len(&mut state.inputs.later_players, count, [0.0; 2]);

        state.inputs.later_players.as_mut_ptr().cast::<f64>()
    })
}

/// Input:
/// x, y, vel_x, vel_y, scale, health, max_health, slow_mult,
/// spike_damages, move_spd_mult, snow_mult.
#[unsafe(no_mangle)]
pub extern "C" fn sim_victim_f64_ptr() -> *mut f64 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();
        state.inputs.victim_f64.as_mut_ptr()
    })
}

/// Input: sid, skin_index, lock_move, is_me, water_immune.
#[unsafe(no_mangle)]
pub extern "C" fn sim_victim_i32_ptr() -> *mut i32 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();
        state.inputs.victim_i32.as_mut_ptr()
    })
}

// -----------------------------------------------------------------------------
// Exported action ABI
// -----------------------------------------------------------------------------

/// Input stride 5: x, y, scale_or_knock, dmg, extra.
#[unsafe(no_mangle)]
pub extern "C" fn sim_actions_f64_ptr(count: usize) -> *mut f64 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();

        ensure_len(&mut state.inputs.actions_f64, count, [0.0; 5]);
        state.prepare_workspace();

        state.inputs.actions_f64.as_mut_ptr().cast::<f64>()
    })
}

/// Input stride 4: tick, kind, owner_sid_or_type, flags.
#[unsafe(no_mangle)]
pub extern "C" fn sim_actions_i32_ptr(count: usize) -> *mut i32 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();

        ensure_len(&mut state.inputs.actions_i32, count, [0; 4]);
        state.prepare_workspace();

        state.inputs.actions_i32.as_mut_ptr().cast::<i32>()
    })
}

// -----------------------------------------------------------------------------
// Exported single simulation ABI
// -----------------------------------------------------------------------------

#[unsafe(no_mangle)]
pub extern "C" fn sim_run(
    ticks: i32,
    team_count: usize,
    later_count: usize,
    action_count: usize,
    ignore_obj_sid: i32,
    opt_flags: u32,
) -> usize {
    SIM_STATE.with_borrow_mut(|state| {
        state.run(RunArgs {
            ticks,
            team_count,
            later_count,
            action_count,
            ignore_obj_sid,
            opt_flags,
        })
    })
}

/// Output: final_x, final_y, total_damage, vel_x, vel_y, health, spike_damages, slow_mult.
#[unsafe(no_mangle)]
pub extern "C" fn sim_out_f64_ptr() -> *const f64 {
    SIM_STATE.with(|cell| {
        cell.borrow().outputs.single_f64.as_ptr()
    })
}

/// Output:
/// spikes_hit, trapped, pit_trapped, teleported, one_ticked, trap_sid, hit_count, skin_index, lock_move.
#[unsafe(no_mangle)]
pub extern "C" fn sim_out_i32_ptr() -> *const i32 {
    SIM_STATE.with(|cell| {
        cell.borrow().outputs.single_i32.as_ptr()
    })
}

/// Unique damaging object SIDs, in first-hit order.
#[unsafe(no_mangle)]
pub extern "C" fn sim_out_hits_ptr() -> *const i32 {
    SIM_STATE.with(|cell| {
        cell.borrow().scratch.collisions.hit_sids.as_ptr()
    })
}

// -----------------------------------------------------------------------------
// Exported incremental world update ABI
// -----------------------------------------------------------------------------

/// Input stride 2: world index, new flags.
#[unsafe(no_mangle)]
pub extern "C" fn sim_patch_i32_ptr(count: usize) -> *mut i32 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();
        ensure_len(&mut state.inputs.patch_i32, count, [0; 2]);
        state.inputs.patch_i32.as_mut_ptr().cast::<i32>()
    })
}

/// Input stride 1: new direction (only used by boost objects).
#[unsafe(no_mangle)]
pub extern "C" fn sim_patch_f64_ptr(count: usize) -> *mut f64 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();
        ensure_len(&mut state.inputs.patch_f64, count, 0.0);
        state.inputs.patch_f64.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_patch_objects(count: usize) {
    SIM_STATE.with(|cell| cell.borrow_mut().patch_objects(count));
}

// -----------------------------------------------------------------------------
// Exported single-tick ABI (MovementPhysicsSimulator.simTick)
// -----------------------------------------------------------------------------

/// Victim f64 field 9 is the movement speed multiplier
/// (build * weapon * hat * accessory, without slowMult) and field 10 the
/// snow multiplier (hat coldM, default 0.75). has_dir = 0 means no input.
#[unsafe(no_mangle)]
pub extern "C" fn sim_tick(
    move_dir: f64,
    has_dir: i32,
    team_count: usize,
    later_count: usize,
    ignore_obj_sid: i32,
    opt_flags: u32,
) {
    SIM_STATE.with_borrow_mut(|state| {
        state.run_tick(
            RunArgs {
                ticks: 1,
                team_count,
                later_count,
                action_count: 0,
                ignore_obj_sid,
                opt_flags,
            },
            if has_dir != 0 { Some(move_dir) } else { None },
        );
    });
}

/// Output: x, y, vel_x, vel_y, health, spike_damages, slow_mult, lock_move.
#[unsafe(no_mangle)]
pub extern "C" fn sim_tick_out_ptr() -> *const f64 {
    SIM_STATE.with(|cell| cell.borrow().outputs.tick_f64.as_ptr())
}

// -----------------------------------------------------------------------------
// Exported batch simulation ABI
// -----------------------------------------------------------------------------

/// Input stride 4: x, y, scale, dmg.
#[unsafe(no_mangle)]
pub extern "C" fn sim_batch_in_f64_ptr(batch_count: usize) -> *mut f64 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();

        ensure_len(&mut state.inputs.batch_f64, batch_count, [0.0; 4]);
        state.prepare_batch(batch_count);

        state.inputs.batch_f64.as_mut_ptr().cast::<f64>()
    })
}

/// Input stride 3: owner_sid, obj_type, flags.
#[unsafe(no_mangle)]
pub extern "C" fn sim_batch_in_i32_ptr(batch_count: usize) -> *mut i32 {
    SIM_STATE.with(|cell| {
        let mut state = cell.borrow_mut();

        ensure_len(&mut state.inputs.batch_i32, batch_count, [0; 3]);
        state.prepare_batch(batch_count);

        state.inputs.batch_i32.as_mut_ptr().cast::<i32>()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn sim_run_batch(
    batch_count: usize,
    ticks: i32,
    team_count: usize,
    later_count: usize,
    extra_action_count: usize,
    ignore_obj_sid: i32,
    opt_flags: u32,
) {
    SIM_STATE.with_borrow_mut(|state| {
        state.run_batch(
            batch_count,
            RunArgs {
                ticks,
                team_count,
                later_count,
                action_count: extra_action_count,
                ignore_obj_sid,
                opt_flags,
            },
        );
    });
}

/// Output stride 3: total_damage, final_x, final_y.
#[unsafe(no_mangle)]
pub extern "C" fn sim_batch_out_f64_ptr() -> *const f64 {
    SIM_STATE.with(|cell| {
        cell.borrow().outputs.batch_f64.as_ptr().cast::<f64>()
    })
}

/// Output stride 6:
/// spikes_hit, trapped, pit_trapped, teleported, one_ticked, trap_sid.
#[unsafe(no_mangle)]
pub extern "C" fn sim_batch_out_i32_ptr() -> *const i32 {
    SIM_STATE.with(|cell| {
        cell.borrow().outputs.batch_i32.as_ptr().cast::<i32>()
    })
}

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    const EPSILON: f64 = 1e-10;

    fn approx(actual: f64, expected: f64) {
        assert!(
            (actual - expected).abs() <= EPSILON,
            "actual={actual:.17}, expected={expected:.17}, delta={:.17}",
            (actual - expected).abs(),
        );
    }

    fn basic_victim() -> Victim {
        Victim {
            x: 1_000.0,
            y: 1_000.0,

            vel_x: 0.0,
            vel_y: 0.0,

            scale: 30.0,

            health: 100.0,
            max_health: 100.0,

            slow_mult: 1.0,
            spike_damages: 0.0,

            move_spd_mult: 1.0,
            snow_mult: 0.75,

            sid: 7,
            skin_index: 0,

            lock_move: false,
            is_me: false,
            water_immune: false,
        }
    }

    fn object(sid: i32, x: f64, y: f64, scale: f64, dmg: f64) -> Object {
        Object {
            sid,
            x,
            y,
            scale,
            dmg,

            owner_sid: 99,
            flags: FLAG_ACTIVE,

            ..Object::default()
        }
    }

    fn trap(sid: i32, x: f64, y: f64) -> Object {
        Object {
            flags: FLAG_ACTIVE | FLAG_IGNORE_COLLISION | FLAG_TRAP,
            ..object(sid, x, y, 25.0, 0.0)
        }
    }

    fn make_pool(objects: &[Object]) -> ObjectPool {
        let mut floats = Vec::with_capacity(objects.len());
        let mut integers = Vec::with_capacity(objects.len());

        for object in objects {
            floats.push([
                object.x,
                object.y,
                object.scale,
                object.dmg,
                0.0,
                0.0,
            ]);

            integers.push([
                object.sid,
                object.obj_type,
                object.owner_sid,
                object.flags,
            ]);
        }

        let mut pool = ObjectPool::default();
        pool.sync(&floats, &integers);

        for (stored, source) in pool.objects.iter_mut().zip(objects) {
            stored.boost_x = source.boost_x;
            stored.boost_y = source.boost_y;
        }

        pool
    }

    fn filter_indices(filter: &SpatialFilter) -> Vec<usize> {
        filter
            .entries
            .iter()
            .map(|entry| entry.world_index as usize)
            .collect()
    }

    fn scenario(
        world: &ObjectPool,
        victim: Victim,
        ticks: i32,
    ) -> Scenario<'_> {
        Scenario {
            world,
            initial: victim,

            team_sids: &[],
            later_players: &[],

            actions_f64: &[],
            actions_i32: &[],

            ticks,
            ignore_obj_sid: -1,

            clear_velocity: false,
            gather_raw_damage: false,
        }
    }

    fn run_scenario(scenario: &Scenario<'_>) -> (Outcome, Vec<i32>) {
        let mut scratch = Scratch::default();

        scratch.prepare(
            scenario.world.len(),
            scenario.actions_f64.len(),
        );

        let outcome = scenario.simulate_single(&mut scratch);

        (outcome, scratch.collisions.hit_sids)
    }

    fn reference_filter(
        pool: &ObjectPool,
        cx: f64,
        cy: f64,
        scale: f64,
    ) -> Vec<usize> {
        let pad = REFILTER_DIST + scale + 2.0;

        pool.objects
            .iter()
            .enumerate()
            .filter_map(|(index, object)| {
                let radius = pad + object.scale;

                let selected = object.active()
                    && (object.x - cx).abs() <= radius
                    && (object.y - cy).abs() <= radius;

                selected.then_some(index)
            })
            .collect()
    }

    fn generated_objects(count: usize) -> Vec<Object> {
        let mut objects = Vec::with_capacity(count);

        for index in 0..count {
            let sid = 100 + index as i32 * 3;

            let x = 2_000.0 + ((index * 137) % 2_201) as f64 - 1_100.0;
            let y = 2_000.0 + ((index * 283) % 2_003) as f64 - 1_000.0;

            let scale = 5.0 + (index % 81) as f64;

            objects.push(object(sid, x, y, scale, 0.0));
        }

        objects
    }

    #[test]
    fn water_immunity_only_applies_before_soldier_swap() {
        // In the river with no objects. TS applies flipper immunity on tick 0
        // only, because skinIndex becomes Soldier Helmet after each tick.
        let world = make_pool(&[]);
        let mut immune = basic_victim();
        immune.y = (RIVER_MIN_Y + RIVER_MAX_Y) / 2.0;
        immune.water_immune = true;
        let mut plain = immune;
        plain.water_immune = false;

        let (one_immune, _) = run_scenario(&scenario(&world, immune, 1));
        let (one_plain, _) = run_scenario(&scenario(&world, plain, 1));
        assert!(one_immune.victim.x < one_plain.victim.x);

        let (two_immune, _) = run_scenario(&scenario(&world, immune, 2));
        let (two_plain, _) = run_scenario(&scenario(&world, plain, 2));
        let drift_immune = two_immune.victim.x - one_immune.victim.x;
        let drift_plain = two_plain.victim.x - one_plain.victim.x;
        // Second-tick current is full strength for both; only the carried velocity differs.
        approx(
            drift_immune - drift_plain,
            (one_immune.victim.vel_x - one_plain.victim.vel_x) * SERVER_UPDATE_SPEED,
        );
    }

    #[test]
    fn deceleration_matches_definition() {
        let expected = 0.993_f64.powf(SERVER_UPDATE_SPEED);

        assert!(
            (PLAYER_DECELERATION - expected).abs() <= f64::EPSILON
        );
    }

    #[test]
    fn spatial_filter_64_objects_matches_linear_reference() {
        let objects = generated_objects(64);
        let pool = make_pool(&objects);

        let mut filter = SpatialFilter::default();

        pool.filter_simulation(2_000.0, 2_000.0, 30.0, -1, &mut filter);

        let expected = reference_filter(&pool, 2_000.0, 2_000.0, 30.0);
        let indices = filter_indices(&filter);

        assert_eq!(indices, expected);
        assert!(!indices.is_empty());
        assert!(indices.len() < 64);

        assert!(indices.windows(2).all(|pair| pair[0] < pair[1]));
    }

    #[test]
    fn spatial_hash_512_objects_matches_linear_reference() {
        let objects = generated_objects(512);
        let pool = make_pool(&objects);

        let mut filter = SpatialFilter::default();

        let centers = [
            (2_000.0, 2_000.0),
            (1_280.0, 1_536.0),
            (1_999.5, 2_047.9),
            (2_048.0, 2_048.0),
            (3_000.0, 2_400.0),
            (0.0, 0.0),
            (14_400.0, 14_400.0),
        ];

        for (cx, cy) in centers {
            pool.filter_simulation(cx, cy, 30.0, -1, &mut filter);

            let expected = reference_filter(&pool, cx, cy, 30.0);
            let indices = filter_indices(&filter);

            assert_eq!(indices, expected);

            assert!(indices.windows(2).all(|pair| {
                pool.objects[pair[0]].sid < pool.objects[pair[1]].sid
            }));
        }
    }

    #[test]
    fn spatial_filter_thresholds_and_large_world() {
        for count in [33, 64, 96, 97, 512, 1024, 1025, 2048] {
            let pool = make_pool(&generated_objects(count));
            let mut filter = SpatialFilter::default();

            pool.filter_simulation(2_000.0, 2_000.0, 35.0, -1, &mut filter);

            assert_eq!(
                filter_indices(&filter),
                reference_filter(&pool, 2_000.0, 2_000.0, 35.0),
                "incorrect filtering at count {count}",
            );
        }
    }

    #[test]
    fn spatial_hash_preserves_order_with_reversed_bucket_links() {
        let objects: Vec<_> = (0..512)
            .map(|index| {
                object(
                    1_000 + index,
                    2_010.0 + (index % 8) as f64,
                    2_010.0,
                    10.0,
                    0.0,
                )
            })
            .collect();

        let pool = make_pool(&objects);
        let mut filter = SpatialFilter::default();

        pool.filter_simulation(2_000.0, 2_000.0, 30.0, -1, &mut filter);

        let expected: Vec<usize> = (0..512).collect();

        assert_eq!(filter_indices(&filter), expected);
    }

    #[test]
    fn spatial_hash_rejects_wrapped_bucket_aliases() {
        let mut objects = generated_objects(128);

        objects[0] = object(100, 2_000.0, 2_000.0, 10.0, 0.0);
        objects[1] = object(103, 6_096.0, 2_000.0, 10.0, 0.0);
        objects[2] = object(106, 2_000.0, 6_096.0, 10.0, 0.0);

        let pool = make_pool(&objects);
        let mut filter = SpatialFilter::default();

        assert_eq!(
            cell_index(2_000.0, 2_000.0),
            cell_index(6_096.0, 2_000.0),
        );

        pool.filter_simulation(2_000.0, 2_000.0, 30.0, -1, &mut filter);

        let indices = filter_indices(&filter);

        assert!(indices.contains(&0));
        assert!(!indices.contains(&1));
        assert!(!indices.contains(&2));

        assert_eq!(
            indices,
            reference_filter(&pool, 2_000.0, 2_000.0, 30.0),
        );
    }

    #[test]
    fn spatial_hash_includes_exact_filter_boundaries() {
        let mut objects = generated_objects(128);

        // pad = 300 + 30 + 2 = 332.
        // object scale 52 gives a total filtering radius of 384.
        objects[0] = object(100, 2_432.0, 2_048.0, 52.0, 0.0);
        objects[1] = object(103, 1_664.0, 2_048.0, 52.0, 0.0);
        objects[2] = object(106, 2_432.001, 2_048.0, 52.0, 0.0);
        objects[3] = object(109, 2_048.0, 2_432.0, 52.0, 0.0);

        let pool = make_pool(&objects);
        let mut filter = SpatialFilter::default();

        pool.filter_simulation(2_048.0, 2_048.0, 30.0, -1, &mut filter);

        let indices = filter_indices(&filter);

        assert!(indices.contains(&0));
        assert!(indices.contains(&1));
        assert!(!indices.contains(&2));
        assert!(indices.contains(&3));
    }

    #[test]
    fn spatial_hash_large_scale_visits_each_bucket_once() {
        let mut objects = generated_objects(512);

        objects[0].scale = 5_000.0;

        let pool = make_pool(&objects);
        let mut filter = SpatialFilter::default();

        pool.filter_simulation(2_000.0, 2_000.0, 30.0, -1, &mut filter);

        let indices = filter_indices(&filter);

        assert_eq!(
            indices,
            reference_filter(&pool, 2_000.0, 2_000.0, 30.0),
        );

        assert!(indices.windows(2).all(|pair| pair[0] < pair[1]));
    }

    #[test]
    fn mid_scan_outside_box_resumes_after_current_index() {
        for count in [64, 512] {
            let mut objects = Vec::with_capacity(count);

            // This earlier spike is outside the original candidate box.
            // Replaying earlier indices after displacement would hit it.
            objects.push(object(10, 1_400.0, 1_000.0, 5.0, 90.0));

            // This object pushes the victim from x=1000 to x=1399.
            objects.push(object(11, 999.0, 1_000.0, 370.0, 0.0));

            // This later spike must still be visited after leaving the box.
            objects.push(object(12, 1_401.0, 1_000.0, 5.0, 20.0));

            for index in 3..count {
                objects.push(object(
                    10 + index as i32,
                    9_000.0,
                    9_000.0,
                    5.0,
                    0.0,
                ));
            }

            let pool = make_pool(&objects);
            let simulation = scenario(&pool, basic_victim(), 1);

            let (outcome, hits) = run_scenario(&simulation);

            assert_eq!(hits, vec![12]);
            assert_eq!(outcome.result.spikes_hit, 1);

            approx(outcome.result.total_damage, 20.0);
            approx(outcome.victim.x, 1_366.0);
        }
    }

    #[test]
    fn spike_collision_applies_damage_and_knockback() {
        let pool = make_pool(&[
            object(42, 965.0, 1_000.0, 10.0, 40.0),
        ]);

        let simulation = scenario(&pool, basic_victim(), 1);

        let (outcome, hits) = run_scenario(&simulation);

        assert_eq!(hits, vec![42]);
        assert_eq!(outcome.result.spikes_hit, 1);

        approx(outcome.result.total_damage, 40.0);
        approx(outcome.victim.health, 60.0);
        approx(outcome.victim.spike_damages, 40.0);

        approx(outcome.victim.x, 1_005.0);
        approx(outcome.victim.y, 1_000.0);

        approx(outcome.victim.vel_x, 1.5 * PLAYER_DECELERATION);
        approx(outcome.victim.vel_y, 0.0);
    }

    #[test]
    fn soldier_helmet_and_raw_damage_are_independent() {
        let pool = make_pool(&[
            object(42, 960.0, 1_000.0, 10.0, 40.0),
        ]);

        let mut victim = basic_victim();
        victim.skin_index = SOLDIER_HELMET_ID;

        let mut simulation = scenario(&pool, victim, 1);

        let (outcome, _) = run_scenario(&simulation);

        approx(outcome.result.total_damage, 30.0);
        approx(outcome.victim.health, 70.0);

        simulation.gather_raw_damage = true;

        let (raw_outcome, _) = run_scenario(&simulation);

        approx(raw_outcome.result.total_damage, 40.0);
        approx(raw_outcome.victim.health, 70.0);
    }

    #[test]
    fn teammate_and_self_owned_spikes_are_harmless() {
        let mut own = object(11, 960.0, 1_000.0, 10.0, 40.0);
        own.owner_sid = 7;

        let mut friendly = object(12, 1_040.0, 1_000.0, 10.0, 40.0);
        friendly.owner_sid = 8;

        let pool = make_pool(&[own, friendly]);

        let mut simulation = scenario(&pool, basic_victim(), 1);
        simulation.team_sids = &[8, 9];

        let (outcome, hits) = run_scenario(&simulation);

        assert!(hits.is_empty());
        assert_eq!(outcome.result.spikes_hit, 0);

        approx(outcome.result.total_damage, 0.0);
        approx(outcome.victim.health, 100.0);
    }

    #[test]
    fn team_membership_uses_current_victim() {
        let mut spike = object(55, 960.0, 1_000.0, 10.0, 40.0);
        spike.owner_sid = 7;

        let pool = make_pool(&[spike]);

        let first = scenario(&pool, basic_victim(), 1);

        let mut other_victim = basic_victim();
        other_victim.sid = 17;

        let second = scenario(&pool, other_victim, 1);

        let (first_outcome, _) = run_scenario(&first);
        let (second_outcome, _) = run_scenario(&second);

        approx(first_outcome.result.total_damage, 0.0);
        approx(second_outcome.result.total_damage, 40.0);
    }

    #[test]
    fn ignore_sid_and_inactive_objects_are_skipped() {
        let mut inactive = object(1, 960.0, 1_000.0, 10.0, 40.0);
        inactive.flags = 0;

        let pool = make_pool(&[
            inactive,
            object(2, 960.0, 1_000.0, 10.0, 40.0),
        ]);

        let mut simulation = scenario(&pool, basic_victim(), 1);
        simulation.ignore_obj_sid = 2;

        let (outcome, hits) = run_scenario(&simulation);

        assert!(hits.is_empty());

        approx(outcome.result.total_damage, 0.0);
        approx(outcome.victim.vel_x, 0.0);
    }

    #[test]
    fn cactus_damage_uses_desert_boundary() {
        let mut cactus = object(42, 960.0, DESERT_TOP, 10.0, 0.0);
        cactus.obj_type = 1;
        cactus.owner_sid = 7;

        let mut victim = basic_victim();
        victim.y = DESERT_TOP;

        let pool = make_pool(&[cactus]);

        let (outcome, hits) = run_scenario(&scenario(&pool, victim, 1));

        assert_eq!(hits, vec![42]);
        approx(outcome.result.total_damage, 35.0);

        cactus.y = DESERT_TOP - 0.01;
        victim.y = cactus.y;

        let pool = make_pool(&[cactus]);

        let (outcome, hits) = run_scenario(&scenario(&pool, victim, 1));

        assert!(hits.is_empty());
        approx(outcome.result.total_damage, 0.0);
    }

    #[test]
    fn collision_padding_distinguishes_local_player() {
        let pool = make_pool(&[
            object(42, 959.25, 1_000.0, 10.0, 40.0),
        ]);

        let mut victim = basic_victim();

        let (other, _) = run_scenario(&scenario(&pool, victim, 1));

        approx(other.result.total_damage, 0.0);

        victim.is_me = true;

        let (local, _) = run_scenario(&scenario(&pool, victim, 1));

        approx(local.result.total_damage, 40.0);
    }

    #[test]
    fn coincident_centers_do_not_generate_nan() {
        let pool = make_pool(&[
            object(42, 1_000.0, 1_000.0, 10.0, 40.0),
        ]);

        let (outcome, hits) = run_scenario(&scenario(
            &pool,
            basic_victim(),
            1,
        ));

        assert_eq!(hits, vec![42]);

        approx(outcome.victim.x, 1_000.0);
        approx(outcome.victim.y, 1_000.0);
        approx(outcome.victim.vel_x, 0.0);
        approx(outcome.victim.vel_y, 0.0);

        assert!(outcome.victim.x.is_finite());
        assert!(outcome.victim.y.is_finite());
    }

    #[test]
    fn trap_and_spike_produce_pit_trapped_on_next_tick() {
        let pool = make_pool(&[
            object(10, 960.0, 1_000.0, 10.0, 40.0),
            trap(11, 1_000.0, 1_000.0),
        ]);

        let first_tick = scenario(&pool, basic_victim(), 1);

        let (first, _) = run_scenario(&first_tick);

        assert!(first.result.trapped);
        assert!(!first.result.pit_trapped);
        assert_eq!(first.result.trap_sid, 11);

        let two_ticks = scenario(&pool, basic_victim(), 2);

        let (second, hits) = run_scenario(&two_ticks);

        assert!(second.result.trapped);
        assert!(second.result.pit_trapped);

        assert_eq!(second.result.trap_sid, 11);
        assert_eq!(second.result.spikes_hit, 2);

        // The SID set remains unique across ticks.
        assert_eq!(hits, vec![10]);

        // First tick has no helmet. Second tick has the Soldier Helmet.
        approx(second.result.total_damage, 70.0);

        // Health resets before the second tick.
        approx(second.victim.health, 70.0);
    }

    #[test]
    fn trap_without_spike_does_not_set_pit_trapped() {
        let pool = make_pool(&[trap(10, 1_000.0, 1_000.0)]);

        let (outcome, _) = run_scenario(&scenario(
            &pool,
            basic_victim(),
            3,
        ));

        assert!(outcome.result.trapped);
        assert!(!outcome.result.pit_trapped);

        assert_eq!(outcome.result.spikes_hit, 0);
    }

    #[test]
    fn generation_marker_deduplicates_damage_within_tick() {
        let pool = make_pool(&[
            object(123, 960.0, 1_000.0, 10.0, 20.0),
        ]);

        let simulation = scenario(&pool, basic_victim(), 1);

        let mut tracker = CollisionTracker::default();
        tracker.prepare(1);

        tracker.begin_simulation(true);
        tracker.clear_collision_map();

        let mut victim = basic_victim();
        let mut result = SimulationResult::default();

        for _ in 0..4 {
            simulation.handle_collision(
                &mut victim,
                &pool.objects[0],
                0.25,
                &mut result,
                &mut tracker,
            );
        }

        assert_eq!(result.spikes_hit, 1);
        assert_eq!(tracker.hit_sids, vec![123]);

        approx(result.total_damage, 20.0);

        tracker.clear_collision_map();

        simulation.handle_collision(
            &mut victim,
            &pool.objects[0],
            1.0,
            &mut result,
            &mut tracker,
        );

        assert_eq!(result.spikes_hit, 2);
        assert_eq!(tracker.hit_sids, vec![123]);

        approx(result.total_damage, 40.0);
    }

    #[test]
    fn generation_rollover_resets_stale_markers() {
        let mut tracker = CollisionTracker::default();

        tracker.prepare(2);

        tracker.stamps[0].collision_generation = 1;
        tracker.stamps[0].hit_generation = 1;

        tracker.collision_marker = u32::MAX;
        tracker.hit_marker = u32::MAX;

        tracker.clear_collision_map();
        tracker.begin_simulation(true);

        assert_eq!(tracker.collision_marker, 1);
        assert_eq!(tracker.hit_marker, 1);

        assert!(!tracker.has_already_collided(0));
        assert_eq!(tracker.stamps[0].hit_generation, 0);
    }

    #[test]
    fn sparse_server_sids_use_dense_storage() {
        let pool = make_pool(&[
            object(1_000_000_000, 960.0, 1_000.0, 10.0, 40.0),
        ]);

        let simulation = scenario(&pool, basic_victim(), 1);

        let mut scratch = Scratch::default();
        scratch.prepare(pool.len(), 0);

        let outcome = simulation.simulate_single(&mut scratch);

        assert_eq!(outcome.result.spikes_hit, 1);
        assert_eq!(scratch.collisions.hit_sids, vec![1_000_000_000]);

        assert_eq!(scratch.collisions.stamps.len(), 2);
    }

    #[test]
    fn temporary_placements_have_independent_negative_sids() {
        let pool = ObjectPool::default();

        let actions_f64 = [
            [1_000.0, 1_000.0, 10.0, 20.0, 0.0],
            [1_000.0, 1_000.0, 10.0, 30.0, 0.0],
        ];

        let actions_i32 = [
            [0, ACTION_PLACE, 99, FLAG_ACTIVE],
            [0, ACTION_PLACE, 99, FLAG_ACTIVE],
        ];

        let mut simulation = scenario(&pool, basic_victim(), 1);

        simulation.actions_f64 = &actions_f64;
        simulation.actions_i32 = &actions_i32;

        let (outcome, hits) = run_scenario(&simulation);

        assert_eq!(hits, vec![-2, -3]);
        assert_eq!(outcome.result.spikes_hit, 2);

        approx(outcome.result.total_damage, 50.0);

        simulation.ignore_obj_sid = -2;

        let (ignored, hits) = run_scenario(&simulation);

        assert_eq!(hits, vec![-3]);
        assert_eq!(ignored.result.spikes_hit, 1);

        approx(ignored.result.total_damage, 30.0);
    }

    #[test]
    fn temporary_placements_persist_across_ticks() {
        let pool = ObjectPool::default();

        let actions_f64 = [
            [1_000.0, 1_000.0, 10.0, 20.0, 0.0],
        ];

        let actions_i32 = [
            [0, ACTION_PLACE, 99, FLAG_ACTIVE],
        ];

        let mut simulation = scenario(&pool, basic_victim(), 3);

        simulation.actions_f64 = &actions_f64;
        simulation.actions_i32 = &actions_i32;

        let (outcome, hits) = run_scenario(&simulation);

        assert_eq!(hits, vec![-2]);
        assert_eq!(outcome.result.spikes_hit, 3);

        approx(outcome.result.total_damage, 20.0 + 15.0 + 15.0);
    }

    #[test]
    fn knockback_action_and_clear_velocity() {
        let pool = ObjectPool::default();

        let mut victim = basic_victim();

        victim.vel_x = -2.0;
        victim.vel_y = 3.0;

        let actions_f64 = [
            [900.0, 1_000.0, 0.25, 8.0, 0.0],
        ];

        let actions_i32 = [
            [0, ACTION_KNOCKBACK, 0, 0],
        ];

        let mut simulation = scenario(&pool, victim, 1);

        simulation.actions_f64 = &actions_f64;
        simulation.actions_i32 = &actions_i32;
        simulation.clear_velocity = true;

        let (outcome, _) = run_scenario(&simulation);

        approx(outcome.victim.x, 1_027.75);
        approx(outcome.victim.y, 1_000.0);

        approx(outcome.victim.vel_x, 0.25 * PLAYER_DECELERATION);
        approx(outcome.victim.vel_y, 0.0);

        approx(outcome.result.total_damage, 8.0);
        approx(outcome.victim.health, 92.0);
    }

    #[test]
    fn unsorted_action_ticks_preserve_action_order() {
        let pool = ObjectPool::default();

        let actions_f64 = [
            [0.0, 0.0, 0.0, 20.0, 0.0],
            [0.0, 0.0, 0.0, 10.0, 0.0],
            [0.0, 0.0, 0.0, 40.0, 0.0],
        ];

        let actions_i32 = [
            [1, ACTION_DAMAGE, 0, 0],
            [0, ACTION_DAMAGE, 0, 0],
            [1, ACTION_DAMAGE, 0, 0],
        ];

        let mut simulation = scenario(&pool, basic_victim(), 2);

        simulation.actions_f64 = &actions_f64;
        simulation.actions_i32 = &actions_i32;

        let (outcome, _) = run_scenario(&simulation);

        approx(outcome.result.total_damage, 10.0 + 45.0);
        approx(outcome.victim.health, 55.0);
    }

    #[test]
    fn lethal_damage_stops_before_post_tick() {
        let pool = ObjectPool::default();

        let mut victim = basic_victim();

        victim.vel_x = 1.0;

        let actions_f64 = [
            [0.0, 0.0, 0.0, 120.0, 0.0],
        ];

        let actions_i32 = [
            [0, ACTION_DAMAGE, 0, 0],
        ];

        let mut simulation = scenario(&pool, victim, 9);

        simulation.actions_f64 = &actions_f64;
        simulation.actions_i32 = &actions_i32;

        let (outcome, _) = run_scenario(&simulation);

        assert!(outcome.result.one_ticked);
        assert_eq!(outcome.victim.skin_index, 0);

        approx(outcome.victim.health, -20.0);
        approx(outcome.result.total_damage, 120.0);

        // Movement occurs before the lethal tick exits.
        approx(outcome.victim.x, 1_111.0);

        // The lethal tick skips deceleration.
        approx(outcome.victim.vel_x, 1.0);
    }

    #[test]
    fn teleport_stops_before_post_tick() {
        let teleport = Object {
            flags: FLAG_ACTIVE | FLAG_IGNORE_COLLISION | FLAG_TELEPORT,
            ..object(12, 1_000.0, 1_000.0, 50.0, 0.0)
        };

        let pool = make_pool(&[teleport]);

        let mut victim = basic_victim();
        victim.vel_x = 0.1;

        let (outcome, _) = run_scenario(&scenario(&pool, victim, 9));

        assert!(outcome.result.teleported);
        assert!(!outcome.result.one_ticked);

        approx(outcome.victim.x, 1_011.1);
        approx(outcome.victim.vel_x, 0.1);
    }

    #[test]
    fn boost_uses_substep_multiplier_and_direction() {
        let speed = 0.8_f64;
        let direction = std::f64::consts::FRAC_PI_2;

        let mut pool = ObjectPool::default();
        pool.sync(
            &[[1_000.0, 1_000.0, 50.0, 0.0, speed, direction]],
            &[[12, 0, 99, FLAG_ACTIVE | FLAG_IGNORE_COLLISION]],
        );

        let boost = &pool.objects[0];
        assert_eq!(
            boost.boost_x.to_bits(),
            (speed * direction.cos()).to_bits(),
        );
        assert_eq!(
            boost.boost_y.to_bits(),
            (speed * direction.sin()).to_bits(),
        );

        let simulation = scenario(&pool, basic_victim(), 1);

        let mut tracker = CollisionTracker::default();

        tracker.prepare(1);
        tracker.begin_simulation(true);
        tracker.clear_collision_map();

        let mut victim = basic_victim();
        let mut result = SimulationResult::default();

        simulation.handle_collision(
            &mut victim,
            boost,
            0.25,
            &mut result,
            &mut tracker,
        );

        approx(victim.vel_x, 0.0);
        approx(victim.vel_y, 0.2);
        assert_eq!(victim.vel_x.to_bits(), (0.25 * boost.boost_x).to_bits());
        assert_eq!(victim.vel_y.to_bits(), (0.25 * boost.boost_y).to_bits());
    }

    #[test]
    fn river_current_and_water_immunity() {
        let pool = ObjectPool::default();

        for y in [RIVER_MIN_Y, 7_200.0, RIVER_MAX_Y] {
            let mut victim = basic_victim();
            victim.y = y;

            let (normal, _) = run_scenario(&scenario(&pool, victim, 1));

            let normal_current = 0.0011 * SERVER_UPDATE_SPEED;

            approx(
                normal.victim.x,
                1_000.0 + normal_current * SERVER_UPDATE_SPEED,
            );

            approx(
                normal.victim.vel_x,
                normal_current * PLAYER_DECELERATION,
            );

            victim.water_immune = true;

            let (immune, _) = run_scenario(&scenario(&pool, victim, 1));

            let immune_current = 0.0011 * 0.4 * SERVER_UPDATE_SPEED;

            approx(
                immune.victim.x,
                1_000.0 + immune_current * SERVER_UPDATE_SPEED,
            );

            approx(
                immune.victim.vel_x,
                immune_current * PLAYER_DECELERATION,
            );
        }
    }

    #[test]
    fn outside_river_has_no_current() {
        let pool = ObjectPool::default();

        for y in [RIVER_MIN_Y - 0.01, RIVER_MAX_Y + 0.01] {
            let mut victim = basic_victim();
            victim.y = y;

            let (outcome, _) = run_scenario(&scenario(&pool, victim, 1));

            approx(outcome.victim.x, 1_000.0);
            approx(outcome.victim.vel_x, 0.0);
        }
    }

    #[test]
    fn directional_movement_applies_snow_and_slow_multipliers() {
        let pool = ObjectPool::default();

        let mut victim = basic_victim();

        victim.y = SNOW_BIOME_TOP;
        victim.slow_mult = 0.5;
        victim.move_spd_mult = 0.8;

        let simulation = scenario(&pool, victim, 1);
        let mut result = SimulationResult::default();

        simulation.handle_movement(
            &mut victim,
            Some(0.0),
            0,
            &mut result,
        );

        let expected = PLAYER_SPEED
            * 0.8
            * (0.5 + 0.0888)
            * 0.75
            * SERVER_UPDATE_SPEED;

        approx(victim.slow_mult, 0.5888);
        approx(victim.vel_x, expected);
        approx(victim.vel_y, 0.0);
    }

    #[test]
    fn directional_movement_applies_river_multiplier() {
        let pool = ObjectPool::default();

        for immune in [false, true] {
            let mut victim = basic_victim();

            victim.y = 7_200.0;
            victim.water_immune = immune;

            let simulation = scenario(&pool, victim, 1);
            let mut result = SimulationResult::default();

            simulation.handle_movement(
                &mut victim,
                Some(0.0),
                0,
                &mut result,
            );

            let movement_mult = if immune { 0.75 } else { 0.33 };

            let current = if immune {
                0.0011 * 0.4 * SERVER_UPDATE_SPEED
            } else {
                0.0011 * SERVER_UPDATE_SPEED
            };

            approx(
                victim.vel_x,
                current + PLAYER_SPEED * movement_mult * SERVER_UPDATE_SPEED,
            );
        }
    }

    #[test]
    fn locked_movement_clears_velocity_and_recovers_slow() {
        let pool = ObjectPool::default();

        let mut victim = basic_victim();

        victim.lock_move = true;
        victim.vel_x = 2.0;
        victim.vel_y = -3.0;
        victim.slow_mult = 0.95;
        victim.y = 7_200.0;

        let simulation = scenario(&pool, victim, 1);

        let mut result = SimulationResult {
            spikes_hit: 1,
            ..SimulationResult::default()
        };

        simulation.handle_movement(
            &mut victim,
            Some(0.0),
            0,
            &mut result,
        );

        approx(victim.vel_x, 0.0);
        approx(victim.vel_y, 0.0);
        approx(victim.slow_mult, 1.0);

        assert!(result.pit_trapped);
    }

    #[test]
    fn substep_depth_rounding_and_clamping() {
        assert_eq!(movement_depth(0.0, 0.0), 1);

        assert_eq!(movement_depth(39.0 / 111.0, 0.0), 1);
        assert_eq!(movement_depth(59.0 / 111.0, 0.0), 1);

        assert_eq!(movement_depth(60.0 / 111.0, 0.0), 2);
        assert_eq!(movement_depth(80.0 / 111.0, 0.0), 2);

        assert_eq!(movement_depth(100.0 / 111.0, 0.0), 3);
        assert_eq!(movement_depth(140.0 / 111.0, 0.0), 4);

        assert_eq!(movement_depth(10.0, -10.0), 4);
    }

    #[test]
    fn post_tick_deceleration_threshold_and_map_clamping() {
        let mut victim = basic_victim();

        victim.x = -500.0;
        victim.y = MAP_SIZE + 500.0;

        victim.vel_x = 0.02;
        victim.vel_y = -1.0;

        victim.post_tick();

        approx(victim.x, 30.0);
        approx(victim.y, MAP_SIZE - 30.0);

        approx(victim.vel_x, 0.0);
        approx(victim.vel_y, -PLAYER_DECELERATION);

        victim.x = MAP_SIZE + 10.0;
        victim.y = -10.0;

        victim.post_tick();

        approx(victim.x, MAP_SIZE - 30.0);
        approx(victim.y, 30.0);
    }

    #[test]
    fn later_player_collision_matches_half_separation() {
        let pool = ObjectPool::default();

        let players = [
            [970.0, 1_000.0],
            [2_000.0, 2_000.0],
        ];

        let mut simulation = scenario(&pool, basic_victim(), 1);
        simulation.later_players = &players;

        let (outcome, _) = run_scenario(&simulation);

        // Distance is 30, so half the missing separation is 20.
        approx(outcome.victim.x, 1_020.0);
        approx(outcome.victim.y, 1_000.0);
    }

    #[test]
    fn later_player_coincident_and_boundary_cases() {
        let pool = ObjectPool::default();

        let players = [
            [1_000.0, 1_000.0],
            [930.0, 1_000.0],
            [1_000.0, 1_070.0],
        ];

        let mut simulation = scenario(&pool, basic_victim(), 1);
        simulation.later_players = &players;

        let (outcome, _) = run_scenario(&simulation);

        approx(outcome.victim.x, 1_000.0);
        approx(outcome.victim.y, 1_000.0);
    }

    #[test]
    fn zero_ticks_return_empty_result() {
        let pool = make_pool(&[
            object(42, 1_000.0, 1_000.0, 10.0, 40.0),
        ]);

        for ticks in [0, -1] {
            let (outcome, hits) = run_scenario(&scenario(
                &pool,
                basic_victim(),
                ticks,
            ));

            assert!(hits.is_empty());
            assert_eq!(outcome.result.spikes_hit, 0);
            assert_eq!(outcome.result.trap_sid, -1);

            approx(outcome.result.total_damage, 0.0);
            approx(outcome.victim.x, 0.0);
            approx(outcome.victim.y, 0.0);
        }
    }

    // -------------------------------------------------------------------------
    // Full exported ABI tests
    // -------------------------------------------------------------------------

    fn reset_export_state() {
        SIM_STATE.with(|cell| {
            *cell.borrow_mut() = SimulationState::default();
        });
    }

    fn prepare_export_fixture() {
        reset_export_state();

        let world_count = 512;
        let action_count = 4;
        let batch_count = 8;

        let _ = sim_obj_f64_ptr(world_count);
        let _ = sim_obj_i32_ptr(world_count);

        let _ = sim_victim_f64_ptr();
        let _ = sim_victim_i32_ptr();

        let _ = sim_team_ptr(2);
        let _ = sim_later_players_ptr(2);

        let _ = sim_actions_f64_ptr(action_count);
        let _ = sim_actions_i32_ptr(action_count);

        let _ = sim_batch_in_f64_ptr(batch_count);
        let _ = sim_batch_in_i32_ptr(batch_count);

        SIM_STATE.with(|cell| {
            let mut state = cell.borrow_mut();
            let inputs = &mut state.inputs;

            inputs.victim_f64 = [
                1_000.0,
                1_000.0,
                0.0,
                0.0,
                30.0,
                100.0,
                100.0,
                1.0,
                0.0,
                1.0,
                0.75,
            ];

            inputs.victim_i32 = [7, 0, 0, 0, 0];

            inputs.team_sids[0] = 8;
            inputs.team_sids[1] = 9;

            inputs.later_players[0] = [1_100.0, 1_000.0];
            inputs.later_players[1] = [1_020.0, 1_060.0];

            for index in 0..world_count {
                inputs.object_f64[index] = [
                    8_000.0 + (index % 32) as f64 * 40.0,
                    8_000.0 + (index / 32) as f64 * 40.0,
                    15.0,
                    0.0,
                    0.0,
                    0.0,
                ];

                inputs.object_i32[index] = [
                    100 + index as i32,
                    0,
                    99,
                    FLAG_ACTIVE,
                ];
            }

            inputs.object_f64[0] = [
                1_125.0,
                1_000.0,
                15.0,
                25.0,
                0.0,
                0.0,
            ];

            inputs.object_f64[1] = [
                940.0,
                1_000.0,
                20.0,
                0.0,
                0.0,
                0.0,
            ];

            inputs.object_i32[1] = [
                101,
                0,
                99,
                FLAG_ACTIVE | FLAG_IGNORE_COLLISION | FLAG_TRAP,
            ];

            // Three shared actions. The fourth slot is reserved for the
            // corresponding scalar candidate placement.
            inputs.actions_f64[0] = [
                900.0,
                1_000.0,
                0.08,
                5.0,
                0.0,
            ];

            inputs.actions_i32[0] = [
                0,
                ACTION_KNOCKBACK,
                0,
                0,
            ];

            inputs.actions_f64[1] = [
                1_000.0,
                1_080.0,
                15.0,
                20.0,
                0.0,
            ];

            inputs.actions_i32[1] = [
                0,
                ACTION_PLACE,
                99,
                FLAG_ACTIVE,
            ];

            inputs.actions_f64[2] = [
                0.0,
                0.0,
                0.0,
                12.0,
                0.0,
            ];

            inputs.actions_i32[2] = [
                1,
                ACTION_DAMAGE,
                0,
                0,
            ];

            inputs.batch_f64.copy_from_slice(&[
                [970.0, 1_000.0, 15.0, 40.0],
                [1_040.0, 1_000.0, 15.0, 35.0],
                [1_010.0, 1_000.0, 20.0, 0.0],
                [1_000.0, 1_030.0, 20.0, 20.0],
                [1_000.0, 1_000.0, 30.0, 0.0],
                [1_000.0, 1_000.0, 30.0, 150.0],
                [5_000.0, 5_000.0, 10.0, 35.0],
                [1_040.0, 1_000.0, 15.0, 35.0],
            ]);

            inputs.batch_i32.copy_from_slice(&[
                [99, 0, FLAG_ACTIVE],
                [99, 0, FLAG_ACTIVE],
                [
                    99,
                    0,
                    FLAG_ACTIVE | FLAG_IGNORE_COLLISION | FLAG_TRAP,
                ],
                [8, 0, FLAG_ACTIVE],
                [
                    99,
                    0,
                    FLAG_ACTIVE | FLAG_IGNORE_COLLISION | FLAG_TELEPORT,
                ],
                [99, 0, FLAG_ACTIVE],
                [99, 0, FLAG_ACTIVE],
                [99, 0, 0],
            ]);
        });

        sim_sync_objects(world_count);
    }

    fn set_scalar_candidate(index: usize) {
        SIM_STATE.with(|cell| {
            let mut state = cell.borrow_mut();
            let inputs = &mut state.inputs;

            let f = inputs.batch_f64[index];
            let i = inputs.batch_i32[index];

            inputs.actions_f64[3] = [
                f[0],
                f[1],
                f[2],
                f[3],
                i[1] as f64,
            ];

            inputs.actions_i32[3] = [
                0,
                ACTION_PLACE,
                i[0],
                i[2],
            ];
        });
    }

    #[test]
    fn exported_pointer_strides_are_contiguous() {
        use std::mem::size_of;

        assert_eq!(size_of::<[f64; 6]>(), 48);
        assert_eq!(size_of::<[i32; 4]>(), 16);

        assert_eq!(size_of::<[f64; 5]>(), 40);
        assert_eq!(size_of::<[f64; 4]>(), 32);

        assert_eq!(size_of::<[f64; 3]>(), 24);
        assert_eq!(size_of::<[i32; 3]>(), 12);
        assert_eq!(size_of::<[i32; 6]>(), 24);

        prepare_export_fixture();

        assert!(!sim_obj_f64_ptr(512).is_null());
        assert!(!sim_obj_i32_ptr(512).is_null());

        assert!(!sim_victim_f64_ptr().is_null());
        assert!(!sim_victim_i32_ptr().is_null());

        assert!(!sim_out_f64_ptr().is_null());
        assert!(!sim_out_i32_ptr().is_null());

        assert!(!sim_batch_out_f64_ptr().is_null());
        assert!(!sim_batch_out_i32_ptr().is_null());
    }

    #[test]
    fn exported_batch_matches_scalar_bit_for_bit() {
        prepare_export_fixture();

        for ticks in [1, 2, 5, 9] {
            for options in [
                0,
                OPT_CLEAR_VELOCITY,
                OPT_GATHER_RAW_DAMAGE,
                OPT_CLEAR_VELOCITY | OPT_GATHER_RAW_DAMAGE,
            ] {
                sim_run_batch(8, ticks, 2, 2, 3, -1, options);

                for index in 0..8 {
                    set_scalar_candidate(index);

                    let hit_count = sim_run(
                        ticks,
                        2,
                        2,
                        4,
                        -1,
                        options,
                    );

                    SIM_STATE.with(|cell| {
                        let state = cell.borrow();

                        let scalar_f = state.outputs.single_f64;
                        let scalar_i = state.outputs.single_i32;

                        let batch_f = state.outputs.batch_f64[index];
                        let batch_i = state.outputs.batch_i32[index];

                        assert_eq!(
                            batch_f[0].to_bits(),
                            scalar_f[2].to_bits(),
                            "damage mismatch for candidate {index}, ticks={ticks}",
                        );

                        assert_eq!(
                            batch_f[1].to_bits(),
                            scalar_f[0].to_bits(),
                            "x mismatch for candidate {index}, ticks={ticks}",
                        );

                        assert_eq!(
                            batch_f[2].to_bits(),
                            scalar_f[1].to_bits(),
                            "y mismatch for candidate {index}, ticks={ticks}",
                        );

                        assert_eq!(
                            batch_i,
                            [
                                scalar_i[0],
                                scalar_i[1],
                                scalar_i[2],
                                scalar_i[3],
                                scalar_i[4],
                                scalar_i[5],
                            ],
                            "integer mismatch for candidate {index}, ticks={ticks}",
                        );

                        assert_eq!(hit_count, scalar_i[6] as usize);

                        assert_eq!(
                            hit_count,
                            state.scratch.collisions.hit_sids.len(),
                        );
                    });
                }
            }
        }
    }

    #[test]
    fn batch_candidates_are_independent() {
        prepare_export_fixture();

        sim_run_batch(8, 3, 2, 2, 3, -1, 0);

        let (first_f, first_i) = SIM_STATE.with(|cell| {
            let state = cell.borrow();

            (
                state.outputs.batch_f64.clone(),
                state.outputs.batch_i32.clone(),
            )
        });

        SIM_STATE.with(|cell| {
            let mut state = cell.borrow_mut();

            state.inputs.batch_f64.reverse();
            state.inputs.batch_i32.reverse();
        });

        sim_run_batch(8, 3, 2, 2, 3, -1, 0);

        SIM_STATE.with(|cell| {
            let state = cell.borrow();

            for index in 0..8 {
                assert_eq!(
                    first_f[index],
                    state.outputs.batch_f64[7 - index],
                );

                assert_eq!(
                    first_i[index],
                    state.outputs.batch_i32[7 - index],
                );
            }
        });
    }

    #[test]
    fn batch_does_not_overwrite_single_results_or_hits() {
        prepare_export_fixture();

        set_scalar_candidate(0);
        sim_run(3, 2, 2, 4, -1, 0);

        let (single_f, single_i, hits) = SIM_STATE.with(|cell| {
            let state = cell.borrow();

            (
                state.outputs.single_f64,
                state.outputs.single_i32,
                state.scratch.collisions.hit_sids.clone(),
            )
        });

        sim_run_batch(8, 9, 2, 2, 3, -1, 0);

        SIM_STATE.with(|cell| {
            let state = cell.borrow();

            assert_eq!(state.outputs.single_f64, single_f);
            assert_eq!(state.outputs.single_i32, single_i);
            assert_eq!(state.scratch.collisions.hit_sids, hits);
        });
    }

    #[test]
    fn repeated_runs_preserve_initial_victim_buffers() {
        prepare_export_fixture();

        let (initial_f, initial_i) = SIM_STATE.with(|cell| {
            let state = cell.borrow();

            (
                state.inputs.victim_f64,
                state.inputs.victim_i32,
            )
        });

        for _ in 0..32 {
            sim_run(9, 2, 2, 3, -1, 0);
            sim_run_batch(8, 9, 2, 2, 3, -1, 0);
        }

        SIM_STATE.with(|cell| {
            let state = cell.borrow();

            assert_eq!(state.inputs.victim_f64, initial_f);
            assert_eq!(state.inputs.victim_i32, initial_i);
        });
    }

    // Capture every reusable Vec's allocation address and capacity.
    // The snapshot itself is stack allocated.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    struct BufferSnapshot {
        buffers: [(usize, usize); 16],
    }

    fn buffer_identity<T>(buffer: &Vec<T>) -> (usize, usize) {
        (buffer.as_ptr() as usize, buffer.capacity())
    }

    fn buffer_snapshot() -> BufferSnapshot {
        SIM_STATE.with(|cell| {
            let state = cell.borrow();

            BufferSnapshot {
                buffers: [
                    buffer_identity(&state.inputs.object_f64),
                    buffer_identity(&state.inputs.object_i32),

                    buffer_identity(&state.inputs.team_sids),
                    buffer_identity(&state.inputs.later_players),

                    buffer_identity(&state.inputs.actions_f64),
                    buffer_identity(&state.inputs.actions_i32),

                    buffer_identity(&state.inputs.batch_f64),
                    buffer_identity(&state.inputs.batch_i32),

                    buffer_identity(&state.outputs.batch_f64),
                    buffer_identity(&state.outputs.batch_i32),

                    buffer_identity(&state.world.objects),
                    buffer_identity(&state.world.links),

                    buffer_identity(&state.scratch.filter.entries),
                    buffer_identity(&state.scratch.temporary),

                    buffer_identity(&state.scratch.collisions.stamps),
                    buffer_identity(&state.scratch.collisions.hit_sids),
                ],
            }
        })
    }

    #[test]
    fn steady_state_sync_single_and_batch_do_not_reallocate_buffers() {
        prepare_export_fixture();

        set_scalar_candidate(0);

        // Warm up the complete execution path.
        sim_run(9, 2, 2, 4, -1, 0);
        sim_run_batch(8, 9, 2, 2, 3, -1, 0);

        let before = buffer_snapshot();

        for iteration in 0..256 {
            let candidate = iteration % 8;

            set_scalar_candidate(candidate);

            sim_sync_objects(512);

            let options = if iteration % 2 == 0 {
                OPT_CLEAR_VELOCITY
            } else {
                OPT_GATHER_RAW_DAMAGE
            };

            sim_run(9, 2, 2, 4, -1, options);

            sim_run_batch(8, 9, 2, 2, 3, -1, options);

            assert_eq!(
                buffer_snapshot(),
                before,
                "buffer allocation changed during iteration {iteration}",
            );
        }
    }

    #[test]
    fn smaller_input_requests_preserve_high_water_allocations() {
        prepare_export_fixture();

        let before = buffer_snapshot();

        for count in [512, 128, 64, 32, 0, 96, 512] {
            let _ = sim_obj_f64_ptr(count);
            let _ = sim_obj_i32_ptr(count);

            sim_sync_objects(count);

            let _ = sim_actions_f64_ptr(2);
            let _ = sim_actions_i32_ptr(2);

            let _ = sim_batch_in_f64_ptr(4);
            let _ = sim_batch_in_i32_ptr(4);

            sim_run(3, 2, 2, 2, -1, 0);
            sim_run_batch(4, 3, 2, 2, 2, -1, 0);

            assert_eq!(buffer_snapshot(), before);
        }
    }

    #[test]
    fn empty_world_and_empty_batch_are_supported() {
        reset_export_state();

        let _ = sim_obj_f64_ptr(0);
        let _ = sim_obj_i32_ptr(0);

        sim_sync_objects(0);

        let _ = sim_batch_in_f64_ptr(0);
        let _ = sim_batch_in_i32_ptr(0);

        SIM_STATE.with(|cell| {
            let mut state = cell.borrow_mut();

            state.inputs.victim_f64 = [
                1_000.0,
                1_000.0,
                0.0,
                0.0,
                30.0,
                100.0,
                100.0,
                1.0,
                0.0,
                1.0,
                0.75,
            ];

            state.inputs.victim_i32 = [7, 0, 0, 0, 0];
        });

        let hit_count = sim_run(9, 0, 0, 0, -1, 0);

        assert_eq!(hit_count, 0);

        sim_run_batch(0, 9, 0, 0, 0, -1, 0);

        SIM_STATE.with(|cell| {
            let state = cell.borrow();

            assert_eq!(
                state.outputs.single_f64,
                [1_000.0, 1_000.0, 0.0, 0.0, 0.0, 100.0, 0.0, 1.0],
            );

            assert_eq!(
                state.outputs.single_i32,
                [0, 0, 0, 0, 0, -1, 0, SOLDIER_HELMET_ID, 0],
            );
        });
    }

    #[test]
    fn batch_shared_actions_preserve_order_and_candidate_sids() {
        let world = ObjectPool::default();

        let actions_f64 = [
            [1_000.0, 1_000.0, 10.0, 8.0, 0.0],
            [0.0, 0.0, 0.0, 5.0, 0.0],
            [1_000.0, 1_000.0, 10.0, 20.0, 0.0],
        ];

        let actions_i32 = [
            [1, ACTION_PLACE, 99, FLAG_ACTIVE],
            [0, ACTION_DAMAGE, 0, 0],
            [0, ACTION_PLACE, 99, FLAG_ACTIVE],
        ];

        let candidates_f64 = [
            [1_000.0, 1_000.0, 10.0, 4.0],
            [1_000.0, 1_000.0, 10.0, 8.0],
        ];

        let candidates_i32 = [
            [99, 0, FLAG_ACTIVE],
            [99, 0, FLAG_ACTIVE],
        ];

        let mut simulation = scenario(&world, basic_victim(), 2);

        simulation.actions_f64 = &actions_f64;
        simulation.actions_i32 = &actions_i32;

        let mut scratch = Scratch::default();
        scratch.prepare(0, actions_f64.len());

        let mut output_f64 = [[0.0; 3]; 2];
        let mut output_i32 = [[0; 6]; 2];

        simulation.simulate_batch(
            &mut scratch,
            &candidates_f64,
            &candidates_i32,
            &mut output_f64,
            &mut output_i32,
        );

        assert_eq!(output_f64[0][0].to_bits(), 53.0_f64.to_bits());
        assert_eq!(output_f64[1][0].to_bits(), 60.0_f64.to_bits());

        assert_eq!(output_i32[0][0], 5);
        assert_eq!(output_i32[1][0], 5);

        // Shared placement is -2, candidate is -3, tick-one placement is -4.
        simulation.ignore_obj_sid = -3;

        simulation.simulate_batch(
            &mut scratch,
            &candidates_f64,
            &candidates_i32,
            &mut output_f64,
            &mut output_i32,
        );

        for output in output_f64 {
            assert_eq!(output[0].to_bits(), 46.0_f64.to_bits());
        }
    }

    #[test]
    fn optimized_movement_depth_matches_original_boundaries() {
        fn original(vx: f64, vy: f64) -> usize {
            let dx = vx * SERVER_UPDATE_SPEED;
            let dy = vy * SERVER_UPDATE_SPEED;

            let speed = (dx * dx + dy * dy).sqrt();

            ((speed / 40.0).round() as usize).clamp(1, 4)
        }

        for distance in [60.0_f64, 100.0, 140.0] {
            let velocity = distance / SERVER_UPDATE_SPEED;
            let bits = velocity.to_bits();

            for offset in 0..=32_u64 {
                for value in [
                    f64::from_bits(bits - offset),
                    f64::from_bits(bits + offset),
                ] {
                    for (vx, vy) in [
                        (value, 0.0),
                        (-value, 0.0),
                        (0.0, value),
                        (value, value),
                    ] {
                        assert_eq!(
                            movement_depth(vx, vy),
                            original(vx, vy),
                            "vx={vx:?}, vy={vy:?}",
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn spatial_filter_excludes_inactive_objects() {
        for count in [64, 512] {
            let mut objects = generated_objects(count);

            objects[0] = object(100, 2_000.0, 2_000.0, 20.0, 40.0);
            objects[0].flags = 0;

            objects[1] = object(103, 2_000.0, 2_000.0, 20.0, 40.0);

            let pool = make_pool(&objects);
            let mut filter = SpatialFilter::default();

            pool.filter_simulation(2_000.0, 2_000.0, 30.0, -1, &mut filter);

            let indices = filter_indices(&filter);

            assert!(!indices.contains(&0));
            assert!(indices.contains(&1));
            assert_eq!(
                indices,
                reference_filter(&pool, 2_000.0, 2_000.0, 30.0),
            );
        }
    }

    #[test]
    fn duplicate_sids_share_collision_markers() {
        let pool = make_pool(&[
            object(42, 1_000.0, 1_000.0, 10.0, 20.0),
            object(42, 1_000.0, 1_000.0, 10.0, 20.0),
        ]);

        let simulation = scenario(&pool, basic_victim(), 1);

        let (outcome, hits) = run_scenario(&simulation);

        assert_eq!(hits, vec![42]);
        assert_eq!(outcome.result.spikes_hit, 1);
        assert_eq!(
            outcome.result.total_damage.to_bits(),
            20.0_f64.to_bits(),
        );
    }
}
