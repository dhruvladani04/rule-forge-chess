/**
 * A pipeline run that is both awaitable (the final result) and async-iterable (progress events),
 * matching 06's `AsyncIterable<Progress> & Promise<CompileResult>` contract.
 */
export class Run<P, R> implements PromiseLike<R>, AsyncIterable<P> {
  private readonly events: P[] = [];
  private waiters: (() => void)[] = [];
  private finished = false;
  readonly result: Promise<R>;

  constructor(exec: (emit: (p: P) => void) => Promise<R>) {
    const p = exec((e) => {
      this.events.push(e);
      this.wake();
    });
    const finish = () => {
      this.finished = true;
      this.wake();
    };
    p.then(finish, finish);
    // Callers that only iterate must not trigger an unhandled rejection; awaiting still rejects.
    p.catch(() => undefined);
    this.result = p;
  }

  private wake() {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  then<A = R, B = never>(
    onfulfilled?: ((value: R) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    return this.result.then(onfulfilled, onrejected);
  }

  async *[Symbol.asyncIterator](): AsyncIterator<P> {
    let i = 0;
    for (;;) {
      while (i < this.events.length) yield this.events[i++] as P;
      if (this.finished) return;
      await new Promise<void>((r) => this.waiters.push(r));
    }
  }
}
