# remote

Wrapper storage with no storage of its own.

- `remotePlugin.ts`: plugin declaration
- `RemoteBackend.ts`: each method is one operation sent to the peer
- `configDiff.ts`: config differences between project and peer
- `transport.ts`: contract of a transport, importable by other plugins
- `transportPoint.ts`: the extension point declared
