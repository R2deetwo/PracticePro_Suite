/**
 * escapeStack.test.ts — the topmost-first Escape discipline (interaction
 * audit D3). One shared stack: overlays register while open, the dispatcher
 * invokes ONLY the topmost handler, so a child overlay never closes its
 * parent and a parent's Escape is inert while a child sits above it.
 *
 * The unit-test environment is node (no DOM, no KeyboardEvent), so the test
 * stubs the window listener surface ONCE for the file: the stack's single
 * window keydown listener is captured and invoked directly, exactly as the
 * browser would. The stack is a module singleton — tests must (and do)
 * unregister everything they register.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { pushEscapeHandler, escapeStackDepth } from '../../src/overlays/primitives/escapeStack';

let keyHandler: ((e: { key: string }) => void) | null = null;

const pressEscape = () => {
  if (!keyHandler) throw new Error('escape listener not attached');
  keyHandler({ key: 'Escape' });
};

beforeAll(() => {
  vi.stubGlobal('window', {
    addEventListener: (_: string, h: (e: { key: string }) => void) => { keyHandler = h; },
    removeEventListener: vi.fn(),
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('escapeStack — topmost-first Escape', () => {
  it('holds LIFO order: the LAST registered handler fires alone', () => {
    const parent = vi.fn();
    const child = vi.fn();
    const unParent = pushEscapeHandler(parent);
    const unChild = pushEscapeHandler(child);

    pressEscape();

    expect(child).toHaveBeenCalledTimes(1);
    expect(parent).not.toHaveBeenCalled();

    unChild();
    unParent();
  });

  it('after the child closes, the parent becomes topmost and closes next', () => {
    const parent = vi.fn();
    const child = vi.fn();
    const unParent = pushEscapeHandler(parent);
    const unChild = pushEscapeHandler(child);

    pressEscape(); // child only
    unChild();
    pressEscape(); // now the parent

    expect(child).toHaveBeenCalledTimes(1);
    expect(parent).toHaveBeenCalledTimes(1);

    unParent();
  });

  it('non-topmost handlers stay inert while a later overlay is open', () => {
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    const unA = pushEscapeHandler(a);
    const unB = pushEscapeHandler(b);
    const unC = pushEscapeHandler(c);

    pressEscape();
    expect(a).not.toHaveBeenCalled();
    expect(b).not.toHaveBeenCalled();
    expect(c).toHaveBeenCalledTimes(1);

    unC(); unB(); unA();
  });

  it('unregister is idempotent and only removes its own handler', () => {
    const a = vi.fn();
    const b = vi.fn();
    const unA = pushEscapeHandler(a);
    const unB = pushEscapeHandler(b);
    unA(); unA(); // double unregister is safe
    pressEscape();
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).not.toHaveBeenCalled();
    unB();
    expect(escapeStackDepth()).toBe(0);
  });

  it('ignores keys that are not Escape', () => {
    const handler = vi.fn();
    const un = pushEscapeHandler(handler);
    keyHandler!({ key: 'Enter' });
    keyHandler!({ key: 'Tab' });
    expect(handler).not.toHaveBeenCalled();
    un();
  });
});
