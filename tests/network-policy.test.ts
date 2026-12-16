import { describe, expect, it } from 'vitest';
import { assertSafeNetworkBinding, isLoopbackHost } from '../src/network-policy.js';

describe('local-first network policy',()=>{
  it('recognizes only explicit loopback addresses',()=>{
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('::1')).toBe(true);
    expect(isLoopbackHost('localhost')).toBe(false);
    expect(isLoopbackHost('127.0.0.2')).toBe(false);
    expect(isLoopbackHost('0.0.0.0')).toBe(false);
  });
  it('allows the default local-only binding without credentials',()=>{
    expect(()=>assertSafeNetworkBinding('127.0.0.1',false,false)).not.toThrow();
  });
  it('rejects network binding unless explicitly enabled',()=>{
    expect(()=>assertSafeNetworkBinding('0.0.0.0',false,true)).toThrow(/Refusing to bind/);
  });
  it('requires authentication for explicit remote access',()=>{
    expect(()=>assertSafeNetworkBinding('0.0.0.0',true,false)).toThrow(/requires CONTINUITY_API_KEY/);
    expect(()=>assertSafeNetworkBinding('0.0.0.0',true,true)).not.toThrow();
  });
});
