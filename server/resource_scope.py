from contextvars import ContextVar, copy_context
import os
import re
import threading


ADMIN_OWNER = "admin"
resource_owner: ContextVar[str | None] = ContextVar("resource_owner", default=None)
resource_aliases: ContextVar[tuple[str, ...]] = ContextVar("resource_aliases", default=())
MEMBER_OWNER = re.compile(r"member-[a-f0-9]{32}")


def in_scope(record: dict) -> bool:
    return resource_owner.get() is None or (record.get("owner") or ADMIN_OWNER) in scoped_owners()


def scoped_owners() -> tuple[str, ...]:
    owner = resource_owner.get()
    return (owner, *resource_aliases.get()) if owner else ()


def scoped_thread(target, *, args=(), **options):
    context = copy_context()
    return threading.Thread(target=context.run, args=(target, *args), **options)


def owner_directory(root: str, owner: str | None) -> str:
    return os.path.join(root, owner) if owner and owner != ADMIN_OWNER else root


def scoped_directory(root: str) -> str:
    return owner_directory(root, resource_owner.get())
