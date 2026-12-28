"""Many small jobs beside each other. The usual pools need locks that the walls refuse: here one process a job, each with a pipe of its own."""
import multiprocessing
from multiprocessing.connection import wait


def _work(to, first, args, do, job): first and first(*args); to.send(do(job))


class Pool:
    check = staticmethod(lambda: None)
    def __init__(s, jobs, initializer=None, initargs=()): s.jobs, s.first, s.args = jobs, initializer, initargs
    def __enter__(s): return s
    def __exit__(s, *_): pass
    def map(s, do, some):
        some = list(some); out, todo, live, c = [None] * len(some), list(range(len(some))), {}, multiprocessing.get_context('spawn')
        try:
            while todo or live:
                while todo and len(live) < s.jobs:
                    k = todo.pop(0); near, far = c.Pipe(duplex=False); p = c.Process(target=_work, args=(far, s.first, s.args, do, some[k]), daemon=True); p.start(); far.close(); live[near] = k, p
                for near in wait(list(live), 1):
                    k, p = live.pop(near)
                    try: out[k] = near.recv()
                    except EOFError: raise RuntimeError('a helper broke off') from None
                    finally: near.close(); p.join()
                s.check()
        finally:
            for _, p in live.values(): p.kill()
        return out
