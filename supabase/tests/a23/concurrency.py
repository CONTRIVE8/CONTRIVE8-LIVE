"""DEV-only direct PostgreSQL concurrency proof. No provider calls, no login tokens.
Uses the exact installed owner-only reservation core with synthetic isolated lanes.
Requires psycopg 3 in the test environment and DEV_DATABASE_URL in a secure env.
Connection must use sslmode=verify-full; no credentials are printed.
"""
import concurrent.futures
import json
import os
import sys
import threading
import uuid

REF = "pvtjbwhwehujmywfgtjj"
DIRECT = f"db.{REF}.supabase.co"


def main():
    dsn = os.environ.get("DEV_DATABASE_URL")
    if not dsn:
        print("BLOCKED: DEV_DATABASE_URL is not available in this runtime")
        return 2
    try:
        import psycopg
        from psycopg.conninfo import conninfo_to_dict
        from psycopg.types.json import Jsonb
    except ImportError:
        print("BLOCKED: install psycopg 3 in the isolated test environment")
        return 2
    info = conninfo_to_dict(dsn)
    host, user = info.get("host", ""), info.get("user", "")
    if (host != DIRECT and not (host.endswith(".pooler.supabase.com") and user == f"postgres.{REF}")) or info.get("sslmode") != "verify-full" or info.get("hostaddr"):
        print("STOP: connection is not an exact DEV host with verified TLS")
        return 2

    def safety(conn):
        with conn.cursor() as cur:
            cur.execute("""select (select generation_enabled from public.ai_control_state where id),
                (select shutdown from public.ai_spend_state where id),
                (select count(*) from public.ai_provider_calls),
                (select count(*) from public.ai_spend_reservations),
                (select daily_limit=0 and monthly_limit=0 from public.ai_spend_limits where scope='global')""")
            if cur.fetchone() != (False, True, 0, 0, True):
                raise RuntimeError("safety state not as expected")

    for dimension, limits in (
        ("rpm", {"rpm": 1, "tpm": 1000, "rpd": 50}),
        ("tpm", {"rpm": 10, "tpm": 10, "rpd": 50}),
        ("rpd", {"rpm": 10, "tpm": 1000, "rpd": 1}),
    ):
        lane = "test:" + str(uuid.uuid4())
        barrier = threading.Barrier(2)

        def contender():
            with psycopg.connect(dsn, connect_timeout=15) as conn:
                safety(conn)
                with conn.cursor() as cur:
                    cur.execute("select pg_backend_pid(), clock_timestamp()")
                    pid, entered = cur.fetchone()
                    barrier.wait(timeout=20)
                    cur.execute("""select ai_quota_internal.reserve(
                      %s,%s,%s,%s,'synthetic-provider','synthetic-model','coding',1,5,5,%s)""",
                        (lane, uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), Jsonb({"model": limits})))
                    outcome = cur.fetchone()[0]
                    # Hold the transaction open so the other session competes for the same final slot.
                    cur.execute("select pg_sleep(2)")
                    cur.execute("select clock_timestamp()")
                    finished = cur.fetchone()[0]
                conn.commit()
                return {"pid": pid, "entered": entered, "finished": finished, "allowed": outcome.get("allowed"), "code": outcome.get("code")}

        try:
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                tasks = [pool.submit(contender) for _ in range(2)]
                results = [t.result(timeout=45) for t in tasks]
            left, right = results
            overlap = left["pid"] != right["pid"] and max(left["entered"], right["entered"]) < min(left["finished"], right["finished"])
            if not overlap or sorted(x["allowed"] for x in results) != [False, True] or not any(x["code"] == dimension for x in results):
                print(f"FAIL {dimension.upper()}: no valid overlapping final-slot proof")
                return 1
            print(f"PASS {dimension.upper()}: distinct overlapping PostgreSQL sessions; one accepted, one refused")
            print(json.dumps(results, default=str))
        finally:
            # Exact random lane, never a live reservation or another test's data.
            with psycopg.connect(dsn, connect_timeout=15) as conn:
                with conn.cursor() as cur:
                    cur.execute("select ai_quota_internal.lock_gate()")
                    cur.execute("select id,request_id,user_id from ai_quota_internal.reservations where lane=%s", (lane,))
                    for rid, request, user_id in cur.fetchall():
                        cur.execute("select ai_quota_internal.release(%s,%s,%s,%s)", (lane, rid, request, user_id))
                    cur.execute("delete from ai_quota_internal.reservations where lane=%s and status in ('released','expired')", (lane,))
                    cur.execute("select count(*) from ai_quota_internal.reservations where lane=%s", (lane,))
                    if cur.fetchone()[0] != 0:
                        raise RuntimeError("synthetic cleanup incomplete")
                safety(conn)
                conn.commit()
            print(f"PASS {dimension.upper()} synthetic cleanup")

    print("PASS all 3 concurrent final-slot proofs; no provider usage")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print("STOP:", type(exc).__name__, "(details suppressed to protect connection credentials)")
        sys.exit(1)
