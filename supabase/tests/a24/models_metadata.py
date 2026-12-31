"""Read-only Google Models API verification. No prompts, usage, or generation.
Requires existing development key provisioned as GEMINI_API_KEY securely.
Never prints credential values, error bodies, or request headers.
"""
import json
import os
import ssl
import sys
import urllib.error
import urllib.request

BASE = "https://generativelanguage.googleapis.com/v1beta/models/"
MODELS = ("gemini-3.8-flash",)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def main():
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        print("BLOCKED: existing DEV GEMINI_API_KEY not available to this runtime")
        return 2
    opener = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    failed = False
    for model in MODELS:
        try:
            req = urllib.request.Request(BASE + model, method="GET", headers={"x-goog-api-key": key, "Accept": "application/json"})
            with opener.open(req, timeout=20) as response:
                obj = json.loads(response.read(512000))
                methods = obj.get("supportedGenerationMethods", [])
                match = response.status == 200 and obj.get("name") == "models/" + model and isinstance(methods, list) and "generateContent" in methods
                print(json.dumps({
                    "model": model, "http": response.status, "exact_metadata_match": match,
                    "input_limit": obj.get("inputTokenLimit") if isinstance(obj.get("inputTokenLimit"), int) else None,
                    "output_limit": obj.get("outputTokenLimit") if isinstance(obj.get("outputTokenLimit"), int) else None,
                    "generateContent_advertised": isinstance(methods, list) and "generateContent" in methods,
                    "streamGenerateContent_explicitly_advertised": isinstance(methods, list) and "streamGenerateContent" in methods,
                    "countTokens_advertised": isinstance(methods, list) and "countTokens" in methods,
                }))
                failed |= not match
        except urllib.error.HTTPError as exc:
            print(json.dumps({"model": model, "http": exc.code, "exact_metadata_match": False}))
            failed = True
        except (OSError, ValueError):
            print(json.dumps({"model": model, "status": "metadata request failed; details suppressed"}))
            failed = True
    print("Metadata only. Free-tier project eligibility and current quotas require separate AI Studio verification. No generation attempted.")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
