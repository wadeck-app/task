/**
 * Ends the process once stdout and stderr have been handed over. On Linux and macOS a pipe is written asynchronously:
 * `process.exit` right after a large write cut the output at 65536 bytes.
 */
export async function exitAfterOutput(
	exitCode: number,
	streams: NodeJS.WritableStream[] = [process.stdout, process.stderr],
	exit: (code: number) => void = code => process.exit(code)
): Promise<void> {
	await Promise.all(streams.map(flushed));
	exit(exitCode);
}

/** A write is called back after the ones before it; a reader that left (`| head`) ends the wait too. */
function flushed(stream: NodeJS.WritableStream): Promise<void> {
	return new Promise(resolve => {
		stream.once('error', () => resolve());
		stream.write('', () => resolve());
	});
}
