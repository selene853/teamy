/**
 * ConfigStore — validates and stores AgentConfig.
 *
 * - `get()` returns the current (immutable copy of the) config.
 * - `update(patch, updatedBy)` validates ALL patched fields against CONFIG_BOUNDS
 *   before writing any change (atomic). Returns a typed ConfigError listing every
 *   out-of-bounds field on failure; leaves the stored config unchanged.
 *
 * Requirements: 7.1, 7.2, 7.3
 */

import {
  AgentConfig,
  CONFIG_BOUNDS,
  ConfigError,
  DEFAULT_CONFIG,
  Result,
  TeammateId,
} from '../types.js';

// ---------------------------------------------------------------------------
// Pure validation helper
// ---------------------------------------------------------------------------

/**
 * Validates every key present in `patch` against CONFIG_BOUNDS.
 * Returns an array of violation descriptors — empty means valid.
 */
export function validateBounds(
  patch: Partial<AgentConfig>,
): ConfigError['invalidFields'] {
  const violations: ConfigError['invalidFields'] = [];

  for (const key of Object.keys(patch) as Array<keyof AgentConfig>) {
    const value = patch[key];
    if (value === undefined) continue;

    const [min, max] = CONFIG_BOUNDS[key];
    if (value < min || value > max) {
      violations.push({ field: key, value, bounds: [min, max] });
    }
  }

  return violations;
}

// ---------------------------------------------------------------------------
// ConfigStore interface
// ---------------------------------------------------------------------------

export interface ConfigStore {
  /** Returns a snapshot of the current config (safe to read; not mutated). */
  get(): AgentConfig;

  /**
   * Applies `patch` on top of the current config atomically.
   *
   * Validates ALL fields in `patch` first. If any field is out of bounds the
   * function returns `{ ok: false, error: ConfigError }` and the stored config
   * is left unchanged.
   *
   * On success returns `{ ok: true, value: AgentConfig }` with the new config.
   */
  update(
    patch: Partial<AgentConfig>,
    updatedBy: TeammateId,
  ): Result<AgentConfig, ConfigError>;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createConfigStore(
  initial: AgentConfig = DEFAULT_CONFIG,
): ConfigStore {
  // Defensive copy so the caller cannot mutate our internal state via the
  // reference they passed in.
  let current: AgentConfig = { ...initial };

  return {
    get(): AgentConfig {
      // Return a shallow copy so callers cannot mutate internal state.
      return { ...current };
    },

    update(
      patch: Partial<AgentConfig>,
      _updatedBy: TeammateId,
    ): Result<AgentConfig, ConfigError> {
      // 1. Validate ALL fields before touching state.
      const invalidFields = validateBounds(patch);

      if (invalidFields.length > 0) {
        const fieldList = invalidFields
          .map(
            ({ field, value, bounds }) =>
              `${field}: ${value} is outside [${bounds[0]}, ${bounds[1]}]`,
          )
          .join('; ');

        return {
          ok: false,
          error: {
            message: `Configuration update rejected — out-of-bounds field(s): ${fieldList}`,
            invalidFields,
          },
        };
      }

      // 2. All fields valid — apply atomically.
      current = { ...current, ...patch };
      return { ok: true, value: { ...current } };
    },
  };
}
