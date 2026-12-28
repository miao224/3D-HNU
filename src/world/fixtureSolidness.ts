/** Machine-readable Wave 7.1A solidness contract. The measured lamp and tree
 * records are emitted as individual descriptors. Other source families remain
 * in fixture-inventory.csv.gz for the next export pass and are represented by
 * their deterministic category anchors here. */
export const FIXTURE_SOLIDNESS_LEDGER = {
  bicycles: { sources: [2109], shape: 'oriented-box', required: true },
  lamps: { sources: [4516, 5144, 2551, 4520, 2711, 5716], shape: 'compound', required: true },
  benches: { sources: [2941, 2552, 5445, 5610], shape: 'compound', required: true },
  bins: { sources: [2570, 2711], shape: 'cylinder', required: true },
  planters: { sources: [1755, 2711, 2717, 2902, 2933, 4517, 5715], shape: 'compound', required: true },
  sports: { sources: [2845, 2913, 2915, 5139, 5609], shape: 'compound', required: true },
  trees: { sourceCount: 872, shape: 'vertical-cylinder', radius: [.18, .32], required: true },
  interiors: { roomCount: 18, shape: 'oriented-box', required: true },
} as const

export type FixtureSolidCategory = keyof typeof FIXTURE_SOLIDNESS_LEDGER
