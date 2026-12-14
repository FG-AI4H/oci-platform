import { describe, expect, it } from 'vitest';
import { clientIp, trustedProxyIps } from './client-ip.js';

/** #631 — the client address behind the load balancer, which a caller can't forge. */

const none = new Set<string>();

describe('clientIp (#631)', () => {
  it('takes the address the load balancer appended, not what the caller wrote', () => {
    // Caller sent "X-Forwarded-For: 6.6.6.6"; the ALB appended 203.0.113.9.
    const ips = ['10.0.1.5', '203.0.113.9', '6.6.6.6'];
    expect(clientIp({ ip: '6.6.6.6', ips }, none)).toBe('203.0.113.9');
  });

  it('through the web app: skips the NAT egress address and the web task', () => {
    // Visitor 198.51.100.4 → ALB → web (10.0.3.8), which forwards the
    // visitor's X-Forwarded-For and calls the public URL from NAT 52.0.0.1.
    const ips = ['10.0.1.5', '52.0.0.1', '198.51.100.4', '6.6.6.6'];
    expect(clientIp({ ips }, trustedProxyIps('52.0.0.1'))).toBe('198.51.100.4');
    // Without the NAT address listed, every visitor shares the NAT's limit.
    expect(clientIp({ ips }, none)).toBe('52.0.0.1');
  });

  it('a local stack: the socket peer', () => {
    expect(clientIp({ ip: '127.0.0.1', ips: ['127.0.0.1'] }, none)).toBe('127.0.0.1');
    expect(clientIp({ ip: '::ffff:127.0.0.1' }, none)).toBe('127.0.0.1');
  });

  it('skips private, loopback, link-local, CGNAT and IPv6 local ranges', () => {
    const ips = [
      '172.20.0.1',
      '192.168.1.1',
      '169.254.1.1',
      '100.64.0.1',
      'fd00::1',
      'fe80::1',
      '2001:db8::7',
    ];
    expect(clientIp({ ips }, none)).toBe('2001:db8::7');
  });

  it('ignores entries that are not addresses', () => {
    expect(clientIp({ ips: ['10.0.0.1', 'garbage', '203.0.113.5'] }, none)).toBe('203.0.113.5');
  });
});
