//! rust/falcon-wasm/src/angles.rs
//!
//! Zero-allocation AngleFinder geometry, interval merging/subtraction,
//! and proportional budget sampling kernel for Falcon.

use std::cell::RefCell;

const TWO_PI: f64 = std::f64::consts::TAU;
const TWO_PI_F32: f32 = std::f64::consts::TAU as f32;
const MAP_SIZE: f64 = 14_400.0;
const RIVER_Y: f64 = MAP_SIZE / 2.0;
const RIVER_SCALE: f64 = 362.0;
const RIVER_EFFECTIVE_SCALE: f64 = RIVER_SCALE - 20.0;
const RIVER_EFFECTIVE_SCALE_SQ: f64 = RIVER_EFFECTIVE_SCALE * RIVER_EFFECTIVE_SCALE;

const CLOSEST_OBJ_DISTANCE_SQ: f64 = 20.0 * 20.0;
const CLOSEST_BLOCKER_DISTANCE_SQ: f64 = 270.0 * 270.0;

const MAX_INTERVALS: usize = 64;
const MAX_INTERVAL_LEN: usize = MAX_INTERVALS * 2;
const MAX_SAMPLES_PER_BUCKET: usize = 70;

const OBS_FLAG_BLOCKER: i32 = 1 << 0;
const OBS_FLAG_OPENING: i32 = 1 << 1;
const OBS_FLAG_OUR_TRAP: i32 = 1 << 2;

const COMPUTE_HAS_SPIKE: u32 = 1 << 0;
const COMPUTE_HAS_TRAP: u32 = 1 << 1;
const COMPUTE_IS_OURS: u32 = 1 << 2;
const COMPUTE_PREPLACE: u32 = 1 << 3;

#[inline(always)]
fn normalize_angle(angle: f64) -> f64 {
    let mut a = angle % TWO_PI;
    if a < 0.0 {
        a += TWO_PI;
    }
    a
}

#[inline(always)]
fn insertion_sort_intervals(arr: &mut [f32], n: usize) {
    let mut i = 2;
    while i < n {
        let current_start = arr[i];
        let current_end = arr[i + 1];
        let mut j = i;
        while j >= 2 && arr[j - 2] > current_start {
            arr[j] = arr[j - 2];
            arr[j + 1] = arr[j - 1];
            j -= 2;
        }
        arr[j] = current_start;
        arr[j + 1] = current_end;
        i += 2;
    }
}

struct ItemIntervals {
    raw: [f32; MAX_INTERVAL_LEN],
    invalid: [f32; MAX_INTERVAL_LEN],
    valid: [f32; MAX_INTERVAL_LEN],
    open: [f32; MAX_INTERVAL_LEN],
    raw_len: usize,
    invalid_len: usize,
    valid_len: usize,
    open_len: usize,
    offset: f64,
    offset_sq: f64,
    scale: f64,
    base_reach: f64,
}

impl Default for ItemIntervals {
    fn default() -> Self {
        Self {
            raw: [0.0; MAX_INTERVAL_LEN],
            invalid: [0.0; MAX_INTERVAL_LEN],
            valid: [0.0; MAX_INTERVAL_LEN],
            open: [0.0; MAX_INTERVAL_LEN],
            raw_len: 0,
            invalid_len: 0,
            valid_len: 0,
            open_len: 0,
            offset: 0.0,
            offset_sq: 0.0,
            scale: 0.0,
            base_reach: 0.0,
        }
    }
}

impl ItemIntervals {
    #[inline(always)]
    fn reset(&mut self, offset: f64, scale: f64) {
        self.raw_len = 0;
        self.invalid_len = 0;
        self.valid_len = 0;
        self.open_len = 0;
        self.offset = offset;
        self.offset_sq = offset * offset;
        self.scale = scale;
        self.base_reach = offset + scale;
    }

    #[inline(always)]
    fn push_interval(
        &mut self,
        opening: bool,
        total_radius: f64,
        distance_sq: f64,
        distance: f64,
        dir: f64,
    ) {
        let (buf, idx) = if opening {
            (&mut self.open, &mut self.open_len)
        } else {
            (&mut self.raw, &mut self.raw_len)
        };
        let mut index = *idx;
        if index + 4 > MAX_INTERVAL_LEN {
            return;
        }

        if distance == 0.0 {
            buf[index] = 0.0;
            buf[index + 1] = TWO_PI_F32;
            index += 2;
        } else {
            let cos_val =
                (self.offset_sq + distance_sq - total_radius * total_radius) / (2.0 * distance * self.offset);
            let clamped = cos_val.clamp(-1.0, 1.0);
            let theta = clamped.acos();
            let start = normalize_angle(dir - theta) as f32;
            let end = normalize_angle(dir + theta) as f32;
            buf[index] = start;
            index += 1;
            if start > end {
                buf[index] = TWO_PI_F32;
                buf[index + 1] = 0.0;
                index += 2;
            }
            buf[index] = end;
            index += 1;
        }

        *idx = index;
    }

    fn resolve(&mut self, tmp: &mut [f32; MAX_INTERVAL_LEN]) {
        self.invalid_len = merge_intervals_into(&mut self.raw, self.raw_len, &mut self.invalid);
        self.valid_len = invert_intervals(&self.invalid, self.invalid_len, &mut self.valid);
        if self.open_len == 0 {
            return;
        }

        self.open_len = merge_intervals_in_place(&mut self.open, self.open_len);
        if self.invalid_len > 0 {
            self.open_len = shrink_intervals(
                &mut self.open,
                self.open_len,
                &self.invalid,
                self.invalid_len,
                tmp,
            );
        }
        if self.open_len > 0 {
            self.valid_len = shrink_intervals(
                &mut self.valid,
                self.valid_len,
                &self.open,
                self.open_len,
                tmp,
            );
        }
    }
}

fn merge_intervals_into(
    source: &mut [f32; MAX_INTERVAL_LEN],
    source_count: usize,
    dest: &mut [f32; MAX_INTERVAL_LEN],
) -> usize {
    if source_count < 2 {
        return 0;
    }
    insertion_sort_intervals(source, source_count);

    let mut current_start = source[0];
    let mut current_end = source[1];
    let mut write_idx = 0;

    let mut i = 2;
    while i < source_count {
        let next_start = source[i];
        let next_end = source[i + 1];
        if next_start <= current_end {
            if next_end > current_end {
                current_end = next_end;
            }
        } else {
            dest[write_idx] = current_start;
            dest[write_idx + 1] = current_end;
            write_idx += 2;
            current_start = next_start;
            current_end = next_end;
        }
        i += 2;
    }

    dest[write_idx] = current_start;
    dest[write_idx + 1] = current_end;
    write_idx + 2
}

fn merge_intervals_in_place(buf: &mut [f32; MAX_INTERVAL_LEN], source_count: usize) -> usize {
    if source_count < 2 {
        return 0;
    }
    insertion_sort_intervals(buf, source_count);

    let mut current_start = buf[0];
    let mut current_end = buf[1];
    let mut write_idx = 0;

    let mut i = 2;
    while i < source_count {
        let next_start = buf[i];
        let next_end = buf[i + 1];
        if next_start <= current_end {
            if next_end > current_end {
                current_end = next_end;
            }
        } else {
            buf[write_idx] = current_start;
            buf[write_idx + 1] = current_end;
            write_idx += 2;
            current_start = next_start;
            current_end = next_end;
        }
        i += 2;
    }

    buf[write_idx] = current_start;
    buf[write_idx + 1] = current_end;
    write_idx + 2
}

fn invert_intervals(
    invalid: &[f32; MAX_INTERVAL_LEN],
    invalid_len: usize,
    valid: &mut [f32; MAX_INTERVAL_LEN],
) -> usize {
    if invalid_len == 0 {
        valid[0] = 0.0;
        valid[1] = TWO_PI_F32;
        return 2;
    }

    let mut last_end: f32 = 0.0;
    let mut index = 0;

    let mut i = 0;
    while i < invalid_len {
        let start = invalid[i];
        let end = invalid[i + 1];

        if start > last_end {
            if index + 2 > MAX_INTERVAL_LEN {
                break;
            }
            valid[index] = last_end;
            valid[index + 1] = start;
            index += 2;
        }

        if end > last_end {
            last_end = end;
        }
        i += 2;
    }

    if (last_end as f64) < TWO_PI && index + 2 <= MAX_INTERVAL_LEN {
        valid[index] = last_end;
        valid[index + 1] = TWO_PI_F32;
        index += 2;
    }

    index
}

fn shrink_intervals(
    target: &mut [f32; MAX_INTERVAL_LEN],
    target_len: usize,
    cuts: &[f32; MAX_INTERVAL_LEN],
    cuts_len: usize,
    out: &mut [f32; MAX_INTERVAL_LEN],
) -> usize {
    if target_len == 0 || cuts_len == 0 {
        return target_len;
    }

    let mut out_len = 0;
    let mut ci = 0;

    let mut ti = 0;
    while ti < target_len {
        let mut start = target[ti];
        let end = target[ti + 1];

        while ci < cuts_len && cuts[ci + 1] <= start {
            ci += 2;
        }

        while ci < cuts_len && cuts[ci] < end {
            let cut_start = cuts[ci];
            let cut_end = cuts[ci + 1];

            if cut_start > start {
                if out_len + 2 > MAX_INTERVAL_LEN {
                    target[..out_len].copy_from_slice(&out[..out_len]);
                    return out_len;
                }
                out[out_len] = start;
                out[out_len + 1] = cut_start;
                out_len += 2;
            }

            if cut_end < end {
                start = cut_end;
                ci += 2;
            } else {
                start = end;
                break;
            }
        }

        if start < end {
            if out_len + 2 > MAX_INTERVAL_LEN {
                break;
            }
            out[out_len] = start;
            out[out_len + 1] = end;
            out_len += 2;
        }
        ti += 2;
    }

    target[..out_len].copy_from_slice(&out[..out_len]);
    out_len
}

fn sample_intervals(
    container: &mut [f32],
    intervals: &[f32; MAX_INTERVAL_LEN],
    interval_len: usize,
    total_width: f64,
    budget: i32,
) -> usize {
    if total_width <= 0.0 || budget <= 0 {
        return 0;
    }

    let max_len = container.len().min(budget as usize);
    let mut index = 0;

    let mut i = 0;
    while i < interval_len {
        if index >= max_len {
            break;
        }

        let sample_start = intervals[i] as f64;
        let sample_end = intervals[i + 1] as f64;
        if sample_end < sample_start {
            i += 2;
            continue;
        }

        let true_width = sample_end - sample_start;
        let ratio = true_width / total_width;
        let mut count = (ratio * (budget as f64)) as i32;
        if count < 0 {
            count = 0;
        }

        if count <= 0 && true_width >= 0.01 && (index as i32) < budget {
            count = 1;
        }
        if count <= 0 {
            i += 2;
            continue;
        }

        if count == 1 {
            container[index] = ((sample_start + sample_end) * 0.5) as f32;
            index += 1;
        } else {
            let step = true_width / ((count - 1) as f64);
            let end_j = (count as usize).min(max_len - index);
            for j in 0..end_j {
                container[index] = (sample_start + step * (j as f64)) as f32;
                index += 1;
            }
        }
        i += 2;
    }

    index
}

fn get_samples(
    samples_out: &mut [f32],
    valid: &[f32; MAX_INTERVAL_LEN],
    valid_len: usize,
    budget: i32,
    preplace_out: Option<&mut [f32]>,
    open: &[f32; MAX_INTERVAL_LEN],
    open_len: usize,
) -> (usize, usize) {
    let eff_open_len = if preplace_out.is_some() { open_len } else { 0 };
    if valid_len < 2 && eff_open_len < 2 {
        return (0, 0);
    }
    if valid_len == 2 && eff_open_len == 0 {
        let w = (valid[1] as f64) - (valid[0] as f64);
        return (sample_intervals(samples_out, valid, 2, w, budget), 0);
    }

    let mut valid_width = 0.0_f64;
    let mut i = 0;
    while i < valid_len {
        valid_width += (valid[i + 1] as f64) - (valid[i] as f64);
        i += 2;
    }

    let mut preplace_width = 0.0_f64;
    if eff_open_len > 0 {
        let mut j = 0;
        while j < eff_open_len {
            preplace_width += (open[j + 1] as f64) - (open[j] as f64);
            j += 2;
        }
    }

    let total_width = valid_width + preplace_width;
    if total_width <= 0.0 {
        return (0, 0);
    }

    let valid_budget = ((valid_width / total_width) * (budget as f64)) as i32;
    let n_valid = sample_intervals(samples_out, valid, valid_len, valid_width, valid_budget);
    let n_pre = if let Some(pre_buf) = preplace_out {
        if eff_open_len > 0 {
            sample_intervals(pre_buf, open, eff_open_len, preplace_width, budget - valid_budget)
        } else {
            0
        }
    } else {
        0
    };

    (n_valid, n_pre)
}

struct AngleFinderState {
    obs_f64: Vec<f64>,
    obs_i32: Vec<i32>,
    spike: ItemIntervals,
    trap: ItemIntervals,
    tmp: [f32; MAX_INTERVAL_LEN],
    // Packed: [0..70]=trap, [70..140]=spike, [140..210]=trapPre, [210..280]=spikePre
    out_samples: [f32; MAX_SAMPLES_PER_BUCKET * 4],
    // [trapCount, spikeCount, trapPreCount, spikePreCount]
    out_counts: [i32; 4],
}

impl Default for AngleFinderState {
    fn default() -> Self {
        Self {
            obs_f64: Vec::new(),
            obs_i32: Vec::new(),
            spike: ItemIntervals::default(),
            trap: ItemIntervals::default(),
            tmp: [0.0; MAX_INTERVAL_LEN],
            out_samples: [0.0; MAX_SAMPLES_PER_BUCKET * 4],
            out_counts: [0; 4],
        }
    }
}

impl AngleFinderState {
    #[inline(always)]
    #[allow(clippy::too_many_arguments)]
    fn add_obstacle(
        &mut self,
        dx: f64,
        dy: f64,
        distance_sq: f64,
        radius_raw: f64,
        is_blocker: bool,
        is_river: bool,
        is_our_trap: bool,
        has_spike: bool,
        has_trap: bool,
        is_ours: bool,
        opening: bool,
    ) -> bool {
        let radius = radius_raw + if is_ours { 0.01 } else { -0.05 };

        let blocks_spike = if has_spike {
            let reach = self.spike.base_reach + radius;
            distance_sq <= reach * reach
        } else {
            false
        };

        let blocks_trap = if has_trap {
            let reach = self.trap.base_reach + radius;
            distance_sq <= reach * reach
        } else {
            false
        };

        if !blocks_spike && !blocks_trap {
            return false;
        }

        let full = distance_sq < CLOSEST_OBJ_DISTANCE_SQ
            || (is_blocker && distance_sq < CLOSEST_BLOCKER_DISTANCE_SQ)
            || (is_river && distance_sq <= RIVER_EFFECTIVE_SCALE_SQ)
            || is_our_trap;

        if full && !opening && (!has_spike || blocks_spike) && (!has_trap || blocks_trap) {
            return true;
        }

        let (distance, dir) = if full {
            (0.0, 0.0)
        } else {
            (distance_sq.sqrt(), dy.atan2(dx))
        };

        if blocks_spike {
            let total_r = self.spike.scale + radius;
            self.spike.push_interval(opening, total_r, distance_sq, distance, dir);
        }
        if blocks_trap {
            let total_r = self.trap.scale + radius;
            self.trap.push_interval(opening, total_r, distance_sq, distance, dir);
        }

        false
    }

    #[allow(clippy::too_many_arguments)]
    fn compute(
        &mut self,
        obs_count: usize,
        norm_x: f64,
        norm_y: f64,
        next_x: f64,
        next_y: f64,
        spike_offset: f64,
        spike_scale: f64,
        trap_offset: f64,
        trap_scale: f64,
        budget: i32,
        flags: u32,
    ) -> usize {
        self.out_counts = [0; 4];

        let has_spike = (flags & COMPUTE_HAS_SPIKE) != 0;
        let has_trap = (flags & COMPUTE_HAS_TRAP) != 0;
        let is_ours = (flags & COMPUTE_IS_OURS) != 0;
        let preplace = (flags & COMPUTE_PREPLACE) != 0;

        if (!has_spike && !has_trap) || budget <= 0 {
            return 0;
        }

        self.spike.reset(if has_spike { spike_offset } else { 0.0 }, spike_scale);
        self.trap.reset(if has_trap { trap_offset } else { 0.0 }, trap_scale);

        let max_base_reach = (if has_spike { self.spike.base_reach } else { 0.0 })
            .max(if has_trap { self.trap.base_reach } else { 0.0 });
        let reach = (max_base_reach + 0.01).ceil();

        let count = obs_count.min(self.obs_i32.len()).min(self.obs_f64.len() / 4);
        for i in 0..count {
            let fi = i * 4;
            let chunk = &self.obs_f64[fi..fi + 4];
            let ox = chunk[0];
            let oy = chunk[1];
            let placement_scale = chunk[2];
            let blocker_or_scale = chunk[3];
            let oflags = self.obs_i32[i];

            let opening = (oflags & OBS_FLAG_OPENING) != 0;
            let (orig_x, orig_y) = if opening { (next_x, next_y) } else { (norm_x, norm_y) };
            let dx = ox - orig_x;
            let dy = oy - orig_y;
            let r = reach + blocker_or_scale;
            if dx.abs() > r || dy.abs() > r {
                continue;
            }
            let dist_sq = dx * dx + dy * dy;
            if dist_sq > r * r {
                continue;
            }

            if i >= 32
                && ((has_spike && self.spike.raw_len + 4 > MAX_INTERVAL_LEN)
                    || (has_trap && self.trap.raw_len + 4 > MAX_INTERVAL_LEN)
                    || (preplace
                        && ((has_spike && self.spike.open_len + 4 > MAX_INTERVAL_LEN)
                            || (has_trap && self.trap.open_len + 4 > MAX_INTERVAL_LEN))))
            {
                break;
            }

            if self.add_obstacle(
                dx,
                dy,
                dist_sq,
                placement_scale,
                (oflags & OBS_FLAG_BLOCKER) != 0,
                false,
                (oflags & OBS_FLAG_OUR_TRAP) != 0,
                has_spike,
                has_trap,
                is_ours,
                opening,
            ) {
                return 0;
            }
        }

        let river_dy = RIVER_Y - norm_y;
        let max_river_reach = reach + RIVER_SCALE;
        if river_dy <= max_river_reach && river_dy >= -max_river_reach
            && self.add_obstacle(
                0.0,
                river_dy,
                river_dy * river_dy,
                RIVER_SCALE,
                false,
                true,
                false,
                has_spike,
                has_trap,
                is_ours,
                false,
            )
        {
            return 0;
        }

        if has_spike {
            self.spike.resolve(&mut self.tmp);
        }
        if has_trap {
            self.trap.resolve(&mut self.tmp);
        }

        let (trap_buf, rest1) = self.out_samples.split_at_mut(MAX_SAMPLES_PER_BUCKET);
        let (spike_buf, rest2) = rest1.split_at_mut(MAX_SAMPLES_PER_BUCKET);
        let (trap_pre_buf, spike_pre_buf) = rest2.split_at_mut(MAX_SAMPLES_PER_BUCKET);

        let mut spike_n = 0;
        let mut spike_pre_n = 0;
        if has_spike {
            let (nv, np) = get_samples(
                spike_buf,
                &self.spike.valid,
                self.spike.valid_len,
                budget,
                if preplace { Some(spike_pre_buf) } else { None },
                &self.spike.open,
                self.spike.open_len,
            );
            spike_n = nv;
            spike_pre_n = np;
        }

        let mut trap_n = 0;
        let mut trap_pre_n = 0;
        if has_trap {
            let (nv, np) = get_samples(
                trap_buf,
                &self.trap.valid,
                self.trap.valid_len,
                budget,
                if preplace { Some(trap_pre_buf) } else { None },
                &self.trap.open,
                self.trap.open_len,
            );
            trap_n = nv;
            trap_pre_n = np;
        }

        self.out_counts[0] = trap_n as i32;
        self.out_counts[1] = spike_n as i32;
        self.out_counts[2] = trap_pre_n as i32;
        self.out_counts[3] = spike_pre_n as i32;

        (trap_n + spike_n + trap_pre_n + spike_pre_n).min(140)
    }
}

thread_local! {
    static AF_STATE: RefCell<AngleFinderState> = RefCell::new(AngleFinderState::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn af_obs_f64_ptr(count: usize) -> *mut f64 {
    AF_STATE.with(|cell| {
        let mut s = cell.borrow_mut();
        let needed = count.saturating_mul(4);
        if s.obs_f64.len() < needed {
            s.obs_f64.resize(needed, 0.0);
        }
        s.obs_f64.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn af_obs_i32_ptr(count: usize) -> *mut i32 {
    AF_STATE.with(|cell| {
        let mut s = cell.borrow_mut();
        if s.obs_i32.len() < count {
            s.obs_i32.resize(count, 0);
        }
        s.obs_i32.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn af_out_counts_ptr() -> *const i32 {
    AF_STATE.with(|cell| cell.borrow().out_counts.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn af_out_samples_ptr() -> *const f32 {
    AF_STATE.with(|cell| cell.borrow().out_samples.as_ptr())
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn af_compute(
    obs_count: usize,
    norm_x: f64,
    norm_y: f64,
    next_x: f64,
    next_y: f64,
    spike_offset: f64,
    spike_scale: f64,
    trap_offset: f64,
    trap_scale: f64,
    budget: i32,
    flags: u32,
) -> usize {
    AF_STATE.with(|cell| {
        cell.borrow_mut().compute(
            obs_count,
            norm_x,
            norm_y,
            next_x,
            next_y,
            spike_offset,
            spike_scale,
            trap_offset,
            trap_scale,
            budget,
            flags,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn budget_clamp_never_exceeds_requested_budget() {
        let mut intervals = [0.0_f32; MAX_INTERVAL_LEN];
        intervals[0] = 0.0;
        intervals[1] = 0.02;
        intervals[2] = 0.03;
        intervals[3] = 0.05;
        intervals[4] = 0.06;
        intervals[5] = 1.06;
        let mut out = [0.0_f32; 70];
        let count = sample_intervals(&mut out, &intervals, 6, 1.04, 16);
        assert!(count <= 16, "expected <= 16 samples, got {count}");
        assert!(count > 0);
    }

    #[test]
    fn open_field_returns_full_budget() {
        let mut state = AngleFinderState::default();
        let total = state.compute(
            0,
            5000.0,
            5000.0,
            5000.0,
            5000.0,
            80.0,
            45.0,
            75.0,
            40.0,
            52,
            COMPUTE_HAS_SPIKE | COMPUTE_IS_OURS,
        );
        assert_eq!(total, 52);
        assert_eq!(state.out_counts[1], 52);
    }

    #[test]
    fn close_blocker_blocks_all_angles() {
        let mut state = AngleFinderState {
            obs_f64: vec![5005.0, 5000.0, 50.0, 50.0],
            obs_i32: vec![0],
            ..Default::default()
        };
        let total = state.compute(
            1,
            5000.0,
            5000.0,
            5000.0,
            5000.0,
            80.0,
            45.0,
            75.0,
            40.0,
            52,
            COMPUTE_HAS_SPIKE | COMPUTE_IS_OURS,
        );
        assert_eq!(total, 0);
    }
}
