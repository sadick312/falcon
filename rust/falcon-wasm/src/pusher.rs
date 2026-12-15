//! rust/falcon-wasm/src/pusher.rs
//!
//! AutoPusher.calculatePushVector() weighting loop (spikeNearRing,
//! hasPinBacking, isSupportedByRing). The JS caller keeps the team/active
//! filtering (it needs Client.isTeam) and passes the surviving hostile spikes.
//!
//! ABI
//! - spikes, stride 4: x, y, scale, near_scale (GameObject.getScale()).
//!   Slots 0..local_count are the local spikes in JS order; slot local_count
//!   is the closest spike ("target"), which is always processed first.
//! - rings, stride 3: x, y, will_break (0/1), in AutoPusher.ringTraps order.
//! - output: push_x, push_y, closest_slot (-1 when none).

use std::cell::RefCell;

const AUTO_PUSH_DISTANCE: f64 = 70.0;
const VECTOR_POWER: f64 = 170.0;
const PIN_BACKING_RADIUS_SQ: f64 = 145.0 * 145.0;
const GAP_PENALTY_WEIGHT: f64 = 45.0;

#[derive(Default)]
struct PusherState {
    spikes: Vec<[f64; 4]>,
    rings: Vec<[f64; 3]>,
    out: [f64; 3],
}

thread_local! {
    static PUSHER: RefCell<PusherState> = RefCell::new(PusherState::default());
}

#[inline(always)]
fn dist_sq(ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let dx = ax - bx;
    let dy = ay - by;
    dx * dx + dy * dy
}

pub struct PushInput<'a> {
    pub spikes: &'a [[f64; 4]],
    pub local_count: usize,
    pub target_local: isize,
    pub rings: &'a [[f64; 3]],
    pub enemy_ring: isize,
    pub enemy_x: f64,
    pub enemy_y: f64,
    pub trap_x: f64,
    pub trap_y: f64,
    pub push_x: f64,
    pub push_y: f64,
    pub ring_mode: bool,
}

impl PushInput<'_> {
    #[inline]
    fn spike_near_ring(&self, s: &[f64; 4]) -> f64 {
        let radius = AUTO_PUSH_DISTANCE + s[3];
        let radius_sq = radius * radius;
        let mut min = dist_sq(self.trap_x, self.trap_y, s[0], s[1]);

        if self.ring_mode && self.rings.len() > 1 {
            for (i, r) in self.rings.iter().enumerate() {
                if i as isize == self.enemy_ring {
                    continue;
                }
                let d = dist_sq(r[0], r[1], s[0], s[1]);
                if d < min {
                    min = d;
                }
            }
        }

        if min <= radius_sq { min } else { -1.0 }
    }

    #[inline]
    fn has_pin_backing(&self, slot: usize) -> bool {
        let s = &self.spikes[slot];
        // `other === spike` in JS: the target slot equals its local copy.
        let same_local = if slot == self.local_count {
            self.target_local
        } else {
            slot as isize
        };

        for (j, o) in self.spikes[..self.local_count].iter().enumerate() {
            if j as isize == same_local {
                continue;
            }
            if dist_sq(s[0], s[1], o[0], o[1]) <= PIN_BACKING_RADIUS_SQ {
                return true;
            }
        }

        for r in self.rings {
            if r[2] != 0.0 {
                continue;
            }
            if dist_sq(s[0], s[1], r[0], r[1]) <= PIN_BACKING_RADIUS_SQ {
                return true;
            }
        }

        false
    }

    #[inline]
    fn is_supported_by_ring(&self, dir_x: f64, dir_y: f64) -> bool {
        if self.rings.len() < 2 {
            return true;
        }

        for (i, r) in self.rings.iter().enumerate() {
            if i as isize == self.enemy_ring || r[2] != 0.0 {
                continue;
            }
            let tdx = r[0] - self.enemy_x;
            let tdy = r[1] - self.enemy_y;
            let t_mag_sq = tdx * tdx + tdy * tdy;
            if t_mag_sq <= 1e-6 {
                continue;
            }
            let dot = tdx * dir_x + tdy * dir_y;
            if dot >= 0.0 || dot * dot < 0.04 * t_mag_sq {
                return true;
            }
        }

        false
    }

    /// Returns (push_x, push_y, closest_slot or -1).
    pub fn run(&self) -> (f64, f64, isize) {
        let mut px = self.push_x;
        let mut py = self.push_y;
        let ex = self.trap_x - self.enemy_x;
        let ey = self.trap_y - self.enemy_y;

        let mut max_weight = f64::NEG_INFINITY;
        let mut closest: isize = -1;

        for i in 0..=self.local_count {
            let slot = if i == 0 { self.local_count } else { i - 1 };
            if i > 0 && (i - 1) as isize == self.target_local {
                continue;
            }

            let s = &self.spikes[slot];
            let d_sq = self.spike_near_ring(s);
            if d_sq < 0.0 {
                continue;
            }

            let sdx = s[0] - self.enemy_x;
            let sdy = s[1] - self.enemy_y;
            let s_mag = (sdx * sdx + sdy * sdy).sqrt();
            let (dx, dy) = if s_mag > 0.0 {
                (sdx / s_mag, sdy / s_mag)
            } else {
                (1.0, 0.0)
            };
            let alignment = dx * px + dy * py;

            if alignment > -0.1 || closest < 0 {
                let distance = d_sq.sqrt();
                let mut weight = VECTOR_POWER - distance + s[2];

                if self.ring_mode {
                    if self.has_pin_backing(slot) {
                        weight += 28.0;
                    }
                    if !self.is_supported_by_ring(dx, dy) {
                        weight -= GAP_PENALTY_WEIGHT;
                    }
                    if weight < 10.0 {
                        weight = 10.0;
                    }
                }

                if weight > max_weight {
                    max_weight = weight;
                    closest = slot as isize;
                }

                px += dx * weight;
                py += dy * weight;
            }

            let trap_align = px * ex + py * ey;
            if trap_align > 0.0 {
                px += ex * 2.0;
                py += ey * 2.0;
            }
        }

        (px, py, closest)
    }
}

/// Reserve `count` spike slots (local spikes + 1 target slot).
#[unsafe(no_mangle)]
pub extern "C" fn ap_spikes_ptr(count: usize) -> *mut f64 {
    PUSHER.with_borrow_mut(|s| {
        if s.spikes.len() < count {
            s.spikes.resize(count, [0.0; 4]);
        }
        s.spikes.as_mut_ptr().cast::<f64>()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn ap_rings_ptr(count: usize) -> *mut f64 {
    PUSHER.with_borrow_mut(|s| {
        if s.rings.len() < count {
            s.rings.resize(count, [0.0; 3]);
        }
        s.rings.as_mut_ptr().cast::<f64>()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn ap_out_ptr() -> *const f64 {
    PUSHER.with_borrow(|s| s.out.as_ptr())
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn ap_push_vector(
    local_count: usize,
    target_local: i32,
    ring_count: usize,
    enemy_ring: i32,
    enemy_x: f64,
    enemy_y: f64,
    trap_x: f64,
    trap_y: f64,
    push_x: f64,
    push_y: f64,
    ring_mode: i32,
) {
    PUSHER.with_borrow_mut(|s| {
        if s.spikes.len() < local_count + 1 || s.rings.len() < ring_count {
            s.out = [push_x, push_y, -1.0];
            return;
        }
        let input = PushInput {
            spikes: &s.spikes[..=local_count],
            local_count,
            target_local: target_local as isize,
            rings: &s.rings[..ring_count],
            enemy_ring: enemy_ring as isize,
            enemy_x,
            enemy_y,
            trap_x,
            trap_y,
            push_x,
            push_y,
            ring_mode: ring_mode != 0,
        };
        let (px, py, closest) = input.run();
        s.out = [px, py, closest as f64];
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_target_pushes_toward_spike() {
        let spikes = [[100.0, 0.0, 45.0, 45.0], [100.0, 0.0, 45.0, 45.0]];
        let input = PushInput {
            spikes: &spikes,
            local_count: 1,
            target_local: 0,
            rings: &[],
            enemy_ring: -1,
            enemy_x: 0.0,
            enemy_y: 0.0,
            trap_x: 0.0,
            trap_y: 0.0,
            push_x: 1.0,
            push_y: 0.0,
            ring_mode: false,
        };
        let (px, py, closest) = input.run();
        assert_eq!(closest, 1);
        assert!(px > 1.0 && py == 0.0);
    }

    #[test]
    fn far_spikes_are_ignored() {
        let spikes = [[900.0, 0.0, 45.0, 45.0]];
        let input = PushInput {
            spikes: &spikes,
            local_count: 0,
            target_local: -1,
            rings: &[],
            enemy_ring: -1,
            enemy_x: 0.0,
            enemy_y: 0.0,
            trap_x: 0.0,
            trap_y: 0.0,
            push_x: 1.0,
            push_y: 0.0,
            ring_mode: true,
        };
        assert_eq!(input.run(), (1.0, 0.0, -1));
    }
}
