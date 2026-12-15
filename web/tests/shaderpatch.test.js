import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyShaderPatches, fastShaderState, shaderPatchesApplied } from '../src/three/shaderpatch.js';

describe('three/shaderpatch.js anchors against pinned three.js', () => {
  it('matches all four Three.js ShaderChunk anchors cleanly', () => {
    applyShaderPatches({ lightCull: true, oneTapLampShadows: true });
    assert.deepEqual(shaderPatchesApplied(), { lightCull: true, oneTapLampShadows: true });
    assert.deepEqual(fastShaderState, {
      pointLoop: true,
      spotLoop: true,
      sunLoop: true,
      pointShadowOneTap: true,
    });
  });
});
