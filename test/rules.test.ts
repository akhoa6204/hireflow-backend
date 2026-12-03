import test from 'node:test';
import assert from 'node:assert/strict';
import { jobTransitions } from '../src/module/jobs';
import { next } from '../src/module/applications';
import { hash, token } from '../src/common/core';
test('archive is terminal; reopen retains job', () => { assert.deepEqual(jobTransitions.ARCHIVED, []); assert.ok(jobTransitions.CLOSED.includes('OPEN')); });
test('pipeline terminal stages have no exits', () => { assert.equal(next.HIRED, undefined); assert.equal(next.REJECTED, undefined); assert.equal(next.WITHDRAWN, undefined); assert.deepEqual(next.SCREENING, ['INTERVIEW', 'REJECTED', 'WITHDRAWN']); });
test('random tokens are distinct and hash deterministic', () => { const a = token(), b = token(); assert.equal(a.length, 64); assert.notEqual(a, b); assert.equal(hash(a), hash(a)); assert.notEqual(hash(a), a); });
