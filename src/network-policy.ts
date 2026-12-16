export function isLoopbackHost(host:string):boolean {
  const value=host.toLowerCase().replace(/^\[|\]$/g,'');
  return value==='localhost' || value==='::1' || value==='127.0.0.1' || value.startsWith('127.');
}

export function assertSafeNetworkBinding(host:string,allowRemoteAccess:boolean,hasAuthentication:boolean):void {
  if(!isLoopbackHost(host) && !allowRemoteAccess) {
    throw new Error('Refusing to bind CONTINUITY to a network interface. Set HOST=127.0.0.1 for local-only use, or explicitly set ALLOW_REMOTE_ACCESS=true for self-hosting.');
  }
  if(allowRemoteAccess && !hasAuthentication) {
    throw new Error('Remote access requires CONTINUITY_API_KEY or CONTINUITY_API_KEYS. Configure authentication before enabling ALLOW_REMOTE_ACCESS.');
  }
}
