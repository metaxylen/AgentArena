"""Started as the child process of python_exec (T-501): installs an audit hook, then runs the
model's code. Usage: python -I sandbox_guard.py WORKDIR CODE

The hook (PEP 578) refuses, with PermissionError: network sockets, starting or signalling
processes (so the code cannot kill the app), native code (ctypes), and file access outside
the working directory, except reading Python's own installation so imports work. Python
code cannot remove an audit hook once it is installed. This raises the bar for a classroom
sandbox; it is still not a security boundary (docs/security.md). Standard library only, and
nothing from this project is imported, so the child sees no app module or setting.
"""

import os
import sys

BLOCKED = {
    # network
    "socket.__new__",
    "socket.connect",
    "socket.bind",
    "socket.getaddrinfo",
    "socket.gethostbyname",
    "socket.gethostbyaddr",
    # processes and signals
    "subprocess.Popen",
    "os.system",
    "os.exec",
    "os.posix_spawn",
    "os.spawn",
    "os.fork",
    "os.forkpty",
    "os.kill",
    "os.killpg",
    "signal.pthread_kill",
    "os.startfile",
    # native code
    "ctypes.dlopen",
    "ctypes.dlsym",
    "ctypes.cdata",
    "ctypes.call_function",
    "sys.remote_exec",
}
# native code, and the C helpers that start processes without the events above
# gc could find the hook's closure and change what it checks
BLOCKED_MODULES = {
    "ctypes",
    "_ctypes",
    "cffi",
    "_cffi_backend",
    "_posixsubprocess",
    "_winapi",
    "gc",
}
# events whose path arguments must be inside the working directory
WRITE_PATH_EVENTS = {
    "os.remove": 1,
    "os.rename": 2,
    "os.rmdir": 1,
    "os.mkdir": 1,
    "os.chmod": 1,
    "os.chown": 1,
    "os.truncate": 1,
    "os.link": 2,
    "os.symlink": 2,
    "os.utime": 1,
    "shutil.rmtree": 1,
    "os.chdir": 1,
}
READ_PATH_EVENTS = {"os.listdir", "os.scandir"}
WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC
DEVICES = {"/dev/null", "/dev/urandom", "/dev/random"}


def install(workdir):
    # The hook reads only these frozen locals: the code runs with this module as __main__,
    # so module globals such as BLOCKED could be changed by it, but locals cannot.
    blocked, blocked_modules = frozenset(BLOCKED), frozenset(BLOCKED_MODULES)
    write_events, read_events = dict(WRITE_PATH_EVENTS), frozenset(READ_PATH_EVENTS)
    write_flags, devices = WRITE_FLAGS, frozenset(DEVICES)
    workdir = os.path.realpath(workdir)
    prefixes = {sys.prefix, sys.base_prefix, sys.exec_prefix, sys.base_exec_prefix}
    read_roots = [os.path.realpath(p) for p in prefixes | set(sys.path) if p]
    realpath, fspath, commonpath = os.path.realpath, os.fspath, os.path.commonpath

    def under(path, roots):
        try:
            full = realpath(fspath(path))
            return any(commonpath([full, root]) == root for root in roots)
        except (TypeError, ValueError):
            return False

    def deny(event):
        raise PermissionError(f"blocked by the python_exec sandbox: {event}")

    def is_write(mode, flags):
        if isinstance(mode, str) and any(c in mode for c in "wax+"):
            return True
        return isinstance(flags, int) and bool(flags & write_flags)

    def hook(event, args):
        if event in blocked:
            deny(event)
        if event == "import" and args and str(args[0]).split(".")[0] in blocked_modules:
            deny(f"import {args[0]}")
        if event == "open":
            path, mode, flags = (list(args) + [None, None, None])[:3]
            if path is None or isinstance(path, int):
                return
            if under(path, [workdir]) or realpath(fspath(path)) in devices:
                return
            if is_write(mode, flags) or not under(path, read_roots):
                deny(f"open {fspath(path)!r}")
        elif event in write_events:
            for path in args[: write_events[event]]:
                if not isinstance(path, int) and not under(path, [workdir]):
                    deny(f"{event} {path!r}")
        elif event in read_events:
            path = args[0] if args and args[0] is not None else "."
            if not isinstance(path, int) and not under(path, [workdir, *read_roots]):
                deny(f"{event} {path!r}")

    sys.addaudithook(hook)


def main():
    workdir, code = sys.argv[1], sys.argv[2]
    del sys.argv[1:]
    install(workdir)
    exec(compile(code, "<agent>", "exec"), {"__name__": "__main__", "__builtins__": __builtins__})


if __name__ == "__main__":
    main()
