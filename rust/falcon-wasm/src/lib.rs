pub mod angles;
pub mod sim;
pub mod pusher;

use std::cell::RefCell;
use std::ptr;

// The TypeScript implementation intentionally uses 1.414.
#[allow(clippy::approx_constant)]
const DIAGONAL: f64 = 1.414;

const NEIGHBORS: [(isize, isize, f64); 8] = [
    (0, -1, 1.0),
    (0, 1, 1.0),
    (-1, 0, 1.0),
    (1, 0, 1.0),
    (-1, -1, DIAGONAL),
    (1, -1, DIAGONAL),
    (-1, 1, DIAGONAL),
    (1, 1, DIAGONAL),
];

#[derive(Clone, Copy)]
struct HeapNode {
    idx: u32,
    x: u16,
    y: u16,
    g: f64,
    f: f64,
}

#[derive(Clone, Copy, Default)]
struct CellState {
    g: f64,
    seen: u32,
    parent: i32,
}

#[derive(Default)]
struct Pathfinder {
    grid: Vec<u8>,
    cells: Vec<CellState>,
    generation: u32,
    heap: Vec<HeapNode>,
    out: Vec<i32>,
}

thread_local! {
    static STATE: RefCell<Pathfinder> =
        RefCell::new(Pathfinder::default());
}

#[inline(always)]
fn heuristic(ax: usize, ay: usize, bx: usize, by: usize) -> f64 {
    let dx = ax.abs_diff(bx);
    let dy = ay.abs_diff(by);

    (dx + dy) as f64 + (DIAGONAL - 2.0) * dx.min(dy) as f64
}

#[inline(always)]
fn heap_push(heap: &mut Vec<HeapNode>, node: HeapNode) -> Option<()> {
    let len = heap.len();

    // The common path has available capacity and allocates nothing.
    if len == heap.capacity() {
        heap.try_reserve(1).ok()?;
    }

    if len == 0 {
        heap.push(node);
        return Some(());
    }

    let mut i = (len - 1) >> 1;
    let parent = heap[i];

    // Equal priorities must retain their insertion position.
    if node.f >= parent.f {
        heap.push(node);
        return Some(());
    }

    // The parent occupies the newly appended position.
    heap.push(parent);

    while i > 0 {
        let parent_index = (i - 1) >> 1;
        let parent_node = heap[parent_index];

        if node.f >= parent_node.f {
            break;
        }

        heap[i] = parent_node;
        i = parent_index;
    }

    heap[i] = node;

    Some(())
}

#[inline(always)]
fn heap_pop(heap: &mut Vec<HeapNode>) -> Option<HeapNode> {
    let top = *heap.first()?;
    let bottom = heap.pop()?;

    let len = heap.len();

    if len == 0 {
        return Some(top);
    }

    let mut i = 0;
    let first_leaf = len >> 1;

    while i < first_leaf {
        let mut child = (i << 1) + 1;
        let right = child + 1;

        if right < len && heap[right].f < heap[child].f {
            child = right;
        }

        let child_node = heap[child];

        if child_node.f >= bottom.f {
            break;
        }

        heap[i] = child_node;
        i = child;
    }

    heap[i] = bottom;

    Some(top)
}

#[inline]
fn grow<T: Copy>(buffer: &mut Vec<T>, len: usize, value: T) -> Option<()> {
    if buffer.len() < len {
        let additional = len - buffer.len();

        buffer.try_reserve(additional).ok()?;
        buffer.resize(len, value);
    }

    Some(())
}

impl Pathfinder {
    #[inline]
    fn grid_ptr(&mut self, len: usize) -> *mut u8 {
        // Parent indices are stored as signed 32-bit integers.
        if len == 0 || len > i32::MAX as usize {
            self.grid.clear();
            self.out.clear();

            return ptr::null_mut();
        }

        if len > self.grid.len() {
            let additional = len - self.grid.len();

            if self.grid.try_reserve(additional).is_err() {
                self.grid.clear();
                self.out.clear();

                return ptr::null_mut();
            }
        }

        // Resizing within the existing capacity does not allocate.
        self.grid.resize(len, 0);
        self.out.clear();

        self.grid.as_mut_ptr()
    }

    #[inline]
    fn prepare(&mut self, len: usize) -> Option<()> {
        grow(&mut self.cells, len, CellState::default())?;

        self.heap.clear();

        // Existing scores and parents are ignored until their
        // generation matches the active search.
        self.generation = self.generation.wrapping_add(1);

        if self.generation == 0 {
            for cell in &mut self.cells {
                cell.seen = 0;
            }
            self.generation = 1;
        }

        Some(())
    }

    #[inline]
    fn reconstruct(
        &mut self,
        start_idx: usize,
        goal_idx: usize,
        width: usize,
    ) -> Option<usize> {
        let mut current = goal_idx;

        loop {
            if self.out.capacity() - self.out.len() < 2 {
                self.out.try_reserve(2).ok()?;
            }

            // Walk backward using Y,X order, then reverse once.
            let y = current / width;
            let x = current - y * width;

            self.out.push(y as i32);
            self.out.push(x as i32);

            if current == start_idx {
                break;
            }

            current = self.cells[current].parent as usize;
        }

        self.out.reverse();

        Some(self.out.len())
    }

    fn search(
        &mut self,
        width: usize,
        height: usize,
        start: (usize, usize),
        goal: (usize, usize),
    ) -> Option<usize> {
        let (start_x, start_y) = start;
        let (goal_x, goal_y) = goal;

        let start_idx = start_y * width + start_x;
        let goal_idx = goal_y * width + goal_x;

        if start_idx == goal_idx {
            self.out.try_reserve(2).ok()?;
            self.out.push(start_x as i32);
            self.out.push(start_y as i32);

            return Some(2);
        }

        if self.grid[goal_idx] == 1 {
            return Some(0);
        }

        let len = self.grid.len();

        self.prepare(len)?;

        let generation = self.generation;
        let fit_u16 = width <= u16::MAX as usize && height <= u16::MAX as usize;

        let grid = self.grid.as_slice();
        let cells = &mut self.cells[..len];
        let heap = &mut self.heap;

        cells[start_idx].seen = generation;
        cells[start_idx].g = 0.0;

        // Precompute neighbor index offsets for the interior fast path.
        let w_isize = width as isize;
        let interior_deltas: [(isize, isize, isize, f64); 8] = [
            (-w_isize, 0, -1, 1.0),
            (w_isize, 0, 1, 1.0),
            (-1, -1, 0, 1.0),
            (1, 1, 0, 1.0),
            (-w_isize - 1, -1, -1, DIAGONAL),
            (-w_isize + 1, 1, -1, DIAGONAL),
            (w_isize - 1, -1, 1, DIAGONAL),
            (w_isize + 1, 1, 1, DIAGONAL),
        ];

        let mut top_x = start_x;
        let mut top_y = start_y;
        let mut top_g = 0.0_f64;
        let mut cur_idx = start_idx;
        let max_interior_x = width.saturating_sub(1);
        let max_interior_y = height.saturating_sub(1);

        loop {
            if cur_idx == goal_idx {
                return self.reconstruct(start_idx, goal_idx, width);
            }

            if top_x > 0 && top_x < max_interior_x && top_y > 0 && top_y < max_interior_y {
                // Interior cell fast path: all 8 neighbors are guaranteed in-bounds (no bounds checks or multiplies).
                for &(d_idx, dx, dy, distance) in &interior_deltas {
                    let next_idx = cur_idx.wrapping_add_signed(d_idx);
                    let cell_val = grid[next_idx];
                    if cell_val == 1 {
                        continue;
                    }

                    let cost_mlt = if cell_val == 2 { 4.0 } else { 1.0 };
                    let tentative_g = top_g + distance * cost_mlt;

                    let state = &mut cells[next_idx];
                    if state.seen == generation && tentative_g >= state.g {
                        continue;
                    }

                    state.seen = generation;
                    state.g = tentative_g;
                    state.parent = cur_idx as i32;

                    let next_x = top_x.wrapping_add_signed(dx);
                    let next_y = top_y.wrapping_add_signed(dy);
                    let f = tentative_g + heuristic(next_x, next_y, goal_x, goal_y);

                    heap_push(
                        heap,
                        HeapNode {
                            idx: next_idx as u32,
                            x: if fit_u16 { next_x as u16 } else { 0 },
                            y: if fit_u16 { next_y as u16 } else { 0 },
                            g: tentative_g,
                            f,
                        },
                    )?;
                }
            } else {
                for &(dx, dy, distance) in &NEIGHBORS {
                    let next_x = top_x.wrapping_add_signed(dx);
                    let next_y = top_y.wrapping_add_signed(dy);

                    if next_x >= width || next_y >= height {
                        continue;
                    }

                    let next_idx = next_y * width + next_x;
                    let cell_val = grid[next_idx];

                    if cell_val == 1 {
                        continue;
                    }

                    let cost_mlt = if cell_val == 2 { 4.0 } else { 1.0 };
                    let tentative_g = top_g + distance * cost_mlt;

                    let state = &mut cells[next_idx];
                    if state.seen == generation && tentative_g >= state.g {
                        continue;
                    }

                    state.seen = generation;
                    state.g = tentative_g;
                    state.parent = cur_idx as i32;

                    let f = tentative_g + heuristic(next_x, next_y, goal_x, goal_y);

                    heap_push(
                        heap,
                        HeapNode {
                            idx: next_idx as u32,
                            x: if fit_u16 { next_x as u16 } else { 0 },
                            y: if fit_u16 { next_y as u16 } else { 0 },
                            g: tentative_g,
                            f,
                        },
                    )?;
                }
            }

            // Discard stale entries before expanding the next node.
            loop {
                let Some(next) = heap_pop(heap) else {
                    return Some(0);
                };

                let index = next.idx as usize;

                if next.g > cells[index].g {
                    continue;
                }

                cur_idx = index;
                top_g = next.g;
                if fit_u16 {
                    top_x = next.x as usize;
                    top_y = next.y as usize;
                } else {
                    top_y = index / width;
                    top_x = index - top_y * width;
                }
                break;
            }
        }
    }

    #[inline]
    fn find_path(
        &mut self,
        x_cells: i32,
        y_cells: i32,
        start_x: i32,
        start_y: i32,
        goal_x: i32,
        goal_y: i32,
    ) -> usize {
        self.out.clear();

        if x_cells <= 0 || y_cells <= 0 {
            return 0;
        }

        if start_x < 0
            || start_x >= x_cells
            || start_y < 0
            || start_y >= y_cells
            || goal_x < 0
            || goal_x >= x_cells
            || goal_y < 0
            || goal_y >= y_cells
        {
            return 0;
        }

        // Reject dimensions outside the representable parent-index
        // range, including products that overflow signed i32.
        let Some(cell_count) = x_cells.checked_mul(y_cells) else {
            return 0;
        };

        if cell_count as usize != self.grid.len() {
            return 0;
        }

        let width = x_cells as usize;
        let height = y_cells as usize;

        let start = (start_x as usize, start_y as usize);
        let goal = (goal_x as usize, goal_y as usize);

        match self.search(width, height, start, goal) {
            Some(len) => len,
            None => {
                // A fallible allocation failed.
                // Never expose a partially reconstructed path.
                self.out.clear();
                0
            }
        }
    }
}

/// Ensures the internal grid contains exactly `len` bytes.
///
/// JavaScript must write the grid into the returned memory before
/// calling `pf_find_path`.
///
/// Returns a null pointer for zero length, unsupported lengths, or
/// allocation failure.
///
/// A later call to `pf_grid_ptr` may invalidate the previous pointer.
#[unsafe(no_mangle)]
pub extern "C" fn pf_grid_ptr(len: usize) -> *mut u8 {
    STATE.with_borrow_mut(|state| state.grid_ptr(len))
}

/// Returns a pointer to the current flat i32 path.
///
/// The readable element count is returned by `pf_find_path`.
/// The output remains valid until the next grid or search operation.
///
/// JavaScript must obtain its memory view after the search because
/// WebAssembly memory may grow during the call.
#[unsafe(no_mangle)]
pub extern "C" fn pf_out_ptr() -> *const i32 {
    STATE.with_borrow(|state| {
        if state.out.is_empty() {
            ptr::null()
        } else {
            state.out.as_ptr()
        }
    })
}

/// Searches the grid previously supplied through `pf_grid_ptr`.
///
/// Returns the number of i32 elements in the output buffer.
/// Each path point occupies two elements in X,Y order.
///
/// Returns zero for invalid inputs, unreachable goals, or allocation
/// failure.
#[unsafe(no_mangle)]
pub extern "C" fn pf_find_path(
    x_cells: i32,
    y_cells: i32,
    start_x: i32,
    start_y: i32,
    goal_x: i32,
    goal_y: i32,
) -> usize {
    STATE.with_borrow_mut(|state| {
        state.find_path(
            x_cells,
            y_cells,
            start_x,
            start_y,
            goal_x,
            goal_y,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn load_grid(rows: &[&str]) -> (i32, i32) {
        let width = rows[0].len();
        let height = rows.len();

        assert!(rows.iter().all(|row| row.len() == width));

        let grid: Vec<u8> = rows
            .iter()
            .flat_map(|row| row.bytes())
            .map(|cell| cell - b'0')
            .collect();

        let pointer = pf_grid_ptr(grid.len());

        assert!(!pointer.is_null());

        STATE.with_borrow_mut(|state| {
            assert_eq!(pointer, state.grid.as_mut_ptr());
            state.grid.copy_from_slice(&grid);
        });

        (width as i32, height as i32)
    }

    fn path(
        rows: &[&str],
        start: (i32, i32),
        goal: (i32, i32),
    ) -> Vec<i32> {
        let (width, height) = load_grid(rows);

        let len = pf_find_path(
            width,
            height,
            start.0,
            start.1,
            goal.0,
            goal.1,
        );

        let pointer = pf_out_ptr();

        STATE.with_borrow(|state| {
            assert_eq!(len, state.out.len());

            if len == 0 {
                assert!(pointer.is_null());
            } else {
                assert_eq!(pointer, state.out.as_ptr());
            }

            state.out.clone()
        })
    }

    #[test]
    fn single_cell() {
        assert_eq!(path(&["0"], (0, 0), (0, 0)), vec![0, 0]);
    }

    #[test]
    fn straight_path() {
        assert_eq!(
            path(&["0000"], (0, 0), (3, 0)),
            vec![0, 0, 1, 0, 2, 0, 3, 0]
        );
    }

    #[test]
    fn diagonal_path() {
        assert_eq!(
            path(&["000", "000", "000"], (0, 0), (2, 2)),
            vec![0, 0, 1, 1, 2, 2]
        );
    }

    #[test]
    fn diagonal_corner_cutting_is_allowed() {
        assert_eq!(
            path(&["01", "10"], (0, 0), (1, 1)),
            vec![0, 0, 1, 1]
        );
    }

    #[test]
    fn wall_detour() {
        assert_eq!(
            path(&["010", "010", "000"], (0, 0), (2, 0)),
            vec![0, 0, 0, 1, 1, 2, 2, 1, 2, 0]
        );
    }

    #[test]
    fn hazard_detour() {
        assert_eq!(
            path(&["000", "020", "000"], (0, 1), (2, 1)),
            vec![0, 1, 1, 0, 2, 1]
        );
    }

    #[test]
    fn unavoidable_hazard() {
        assert_eq!(
            path(&["020"], (0, 0), (2, 0)),
            vec![0, 0, 1, 0, 2, 0]
        );
    }

    #[test]
    fn unreachable_goal() {
        assert!(
            path(&["010", "010", "010"], (0, 0), (2, 2)).is_empty()
        );
    }

    #[test]
    fn blocked_goal() {
        assert!(path(&["001"], (0, 0), (2, 0)).is_empty());
    }

    #[test]
    fn blocked_start_can_be_left() {
        assert_eq!(
            path(&["100"], (0, 0), (2, 0)),
            vec![0, 0, 1, 0, 2, 0]
        );
    }

    #[test]
    fn blocked_start_equals_goal() {
        assert_eq!(path(&["1"], (0, 0), (0, 0)), vec![0, 0]);
    }

    #[test]
    fn heap_tie_breaking_matches_reference() {
        assert_eq!(
            path(
                &["0000", "0000", "0000", "0000"],
                (0, 0),
                (3, 1),
            ),
            vec![0, 0, 1, 0, 2, 1, 3, 1]
        );

        assert_eq!(
            path(
                &["0110", "0000", "0000", "1000"],
                (0, 1),
                (3, 2),
            ),
            vec![0, 1, 1, 1, 2, 2, 3, 2]
        );
    }

    #[test]
    fn stale_entries_and_improved_scores() {
        assert_eq!(
            path(&["010", "212", "020"], (0, 0), (2, 0)),
            vec![0, 0, 0, 1, 0, 2, 1, 2, 2, 2, 2, 1, 2, 0]
        );
    }

    #[test]
    fn invalid_dimensions_and_coordinates() {
        load_grid(&["00", "00"]);

        assert_eq!(pf_find_path(0, 2, 0, 0, 1, 1), 0);
        assert_eq!(pf_find_path(2, 0, 0, 0, 1, 1), 0);
        assert_eq!(pf_find_path(-2, 2, 0, 0, 1, 1), 0);
        assert_eq!(pf_find_path(2, -2, 0, 0, 1, 1), 0);
        assert_eq!(pf_find_path(2, 2, -1, 0, 1, 1), 0);
        assert_eq!(pf_find_path(2, 2, 0, -1, 1, 1), 0);
        assert_eq!(pf_find_path(2, 2, 0, 0, -1, 1), 0);
        assert_eq!(pf_find_path(2, 2, 0, 0, 1, -1), 0);
        assert_eq!(pf_find_path(2, 2, 2, 0, 1, 1), 0);
        assert_eq!(pf_find_path(2, 2, 0, 2, 1, 1), 0);
        assert_eq!(pf_find_path(2, 2, 0, 0, 2, 1), 0);
        assert_eq!(pf_find_path(2, 2, 0, 0, 1, 2), 0);
        assert_eq!(pf_find_path(3, 3, 0, 0, 1, 1), 0);

        assert!(pf_out_ptr().is_null());
    }

    #[test]
    fn dimension_overflow_is_rejected() {
        load_grid(&["00", "00"]);

        assert_eq!(
            pf_find_path(i32::MAX, i32::MAX, 0, 0, 1, 1),
            0
        );

        assert_eq!(
            pf_find_path(65_536, 65_536, 0, 0, 1, 1),
            0
        );
    }

    #[test]
    fn zero_length_grid_clears_previous_grid() {
        load_grid(&["00"]);

        assert_eq!(pf_find_path(2, 1, 0, 0, 1, 0), 4);

        assert!(pf_grid_ptr(0).is_null());
        assert!(pf_out_ptr().is_null());

        assert_eq!(pf_find_path(2, 1, 0, 0, 1, 0), 0);
    }

    #[test]
    fn oversized_grid_is_rejected() {
        assert!(pf_grid_ptr(usize::MAX).is_null());
        assert_eq!(pf_find_path(1, 1, 0, 0, 0, 0), 0);
    }

    #[test]
    fn invalid_search_clears_previous_output() {
        load_grid(&["000"]);

        assert_eq!(pf_find_path(3, 1, 0, 0, 2, 0), 6);
        assert!(!pf_out_ptr().is_null());

        assert_eq!(pf_find_path(3, 1, 0, 0, 3, 0), 0);
        assert!(pf_out_ptr().is_null());
    }

    #[test]
    fn changing_grid_sizes_preserves_correctness() {
        for _ in 0..20 {
            assert_eq!(
                path(&["000", "000", "000"], (0, 0), (2, 2)),
                vec![0, 0, 1, 1, 2, 2]
            );

            assert_eq!(
                path(&["00"], (1, 0), (0, 0)),
                vec![1, 0, 0, 0]
            );

            assert!(
                path(&["010", "010", "010"], (0, 0), (2, 2))
                    .is_empty()
            );
        }
    }

    #[test]
    fn steady_state_reuses_all_buffer_capacities() {
        let mut state = Pathfinder::default();

        let pointer = state.grid_ptr(4096);

        assert!(!pointer.is_null());

        state.grid.fill(0);

        let expected_len = state.find_path(64, 64, 0, 0, 63, 63);

        assert_eq!(expected_len, 128);

        let capacities = (
            state.grid.capacity(),
            state.cells.capacity(),
            state.heap.capacity(),
            state.out.capacity(),
        );

        let output_pointer = state.out.as_ptr();

        for _ in 0..100 {
            assert_eq!(state.grid_ptr(4096), pointer);

            let len = state.find_path(64, 64, 0, 0, 63, 63);

            assert_eq!(len, expected_len);
            assert_eq!(state.out.as_ptr(), output_pointer);

            assert_eq!(
                (
                    state.grid.capacity(),
                    state.cells.capacity(),
                    state.heap.capacity(),
                    state.out.capacity(),
                ),
                capacities
            );
        }
    }

    #[test]
    fn generation_overflow_resets_seen_buffer() {
        let mut state = Pathfinder::default();

        assert!(!state.grid_ptr(16).is_null());

        state.prepare(16).unwrap();
        for cell in &mut state.cells {
            cell.seen = 1;
        }
        state.generation = u32::MAX;

        state.prepare(4).unwrap();

        assert_eq!(state.generation, 1);
        assert!(state.cells.iter().all(|cell| cell.seen == 0));

        assert_eq!(state.find_path(4, 4, 0, 0, 3, 3), 8);
        assert_eq!(state.out, vec![0, 0, 1, 1, 2, 2, 3, 3]);
    }
}
