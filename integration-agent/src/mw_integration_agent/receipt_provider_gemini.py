"""Gemini on Vertex AI receipt provider: one generateContent call per attempt, VM identity, no API key.

The shared prompt and schema are sent unchanged (schema translated to Vertex's OpenAPI subset),
temperature 0, JSON response mode and the least thinking the model allows (thinking_config). A transient failure (429, 5xx, timeout,
connection error) is retried once while the caller's deadline allows it. Recognition has no side
effect, so a retry after an uncertain attempt is safe.
"""
import base64
import io
import json
import re
import socket
import time
import urllib.error
import urllib.request

from PIL import Image

from . import http
from .config import ConfigurationError
from .receipt_image import RecognitionUnavailable, asked

ATTEMPT_TIMEOUT = 36  # recognizer: one attempt inside its 40 s provider deadline (42 s request bound)
MAX_SIDE = 1600  # long side sent to Gemini; phone photos are downscaled, aspect kept
JPEG_QUALITY = 85
# Receipt cycle (not interactive): config receipt_cycle_gemini_attempt_seconds / _total_seconds.
CYCLE_ATTEMPT = 25
CYCLE_TOTAL = 60
RETRY_MINIMUM = 3  # seconds a retry needs to be worth starting
RETRY_PAUSE = 1
RESPONSE_LIMIT = 1_048_576
TRANSIENT = (429, 500, 502, 503, 504)
# Fixed model versions only: stable GA ids (gemini-2.5-flash) or suffixed ones (gemini-2.0-flash-001).
# Moving aliases and non-GA ids (-latest, -preview, -exp) are rejected.
MODEL = re.compile(r'gemini-\d+(?:\.\d+)?-(?:flash|flash-lite|pro)(?:-\d{3})?')
MOVING = ('latest', 'preview', 'exp')
LOCATION = re.compile(r'global|[a-z]+-[a-z]+\d+')
PROJECT = re.compile(r'[a-z][a-z0-9-]{4,28}[a-z0-9]')


def validate(config):
    if not isinstance(config.get('gemini_project'), str) or not PROJECT.fullmatch(config['gemini_project']):
        raise ConfigurationError('gemini_project must be a GCP project id')
    if not isinstance(config.get('gemini_location'), str) or not LOCATION.fullmatch(config['gemini_location']):
        raise ConfigurationError('gemini_location must be a Vertex AI region or global')
    name = config.get('gemini_model')
    if not isinstance(name, str) or not MODEL.fullmatch(name) or any(word in name for word in MOVING):
        raise ConfigurationError('gemini_model must be an exact versioned model id')


def cycle_timeouts(config):
    """(per-attempt, total) seconds for the receipt cycle; whole numbers, attempt 5..60, total attempt..120."""
    attempt = config.get('receipt_cycle_gemini_attempt_seconds', CYCLE_ATTEMPT)
    total = config.get('receipt_cycle_gemini_total_seconds', CYCLE_TOTAL)
    if type(attempt) is not int or type(total) is not int or not 5 <= attempt <= 60 or not attempt <= total <= 120:
        raise ConfigurationError('receipt_cycle_gemini_attempt_seconds must be 5..60 and _total_seconds attempt..120')
    return attempt, total


def model(config):
    validate(config)
    return config['gemini_model']


def endpoint(config):
    validate(config)
    location = config['gemini_location']
    host = 'aiplatform.googleapis.com' if location == 'global' else location + '-aiplatform.googleapis.com'
    return (f"https://{host}/v1/projects/{config['gemini_project']}/locations/{location}"
            f"/publishers/google/models/{config['gemini_model']}:generateContent")


def vertex_schema(schema):
    """The shared JSON schema in Vertex's OpenAPI subset: uppercase types, no additionalProperties."""
    result = {'type': schema['type'].upper()}
    if 'properties' in schema:
        result['properties'] = {k: vertex_schema(v) for k, v in schema['properties'].items()}
    if 'required' in schema:
        result['required'] = list(schema['required'])
    if 'items' in schema:
        result['items'] = vertex_schema(schema['items'])
    return result


def thinking_config(model_id):
    """Gemini 3 and later: thinkingLevel LOW (MINIMAL is invalid; thinkingBudget is the 2.5 field).
    Gemini 2.x Flash and Flash-Lite: thinkingBudget 0. Gemini 2.x Pro cannot disable thinking: none."""
    major = int(re.match(r'gemini-(\d+)', model_id).group(1))
    if major >= 3:
        return {'thinkingLevel': 'LOW'}
    if '-flash' in model_id:
        return {'thinkingBudget': 0}
    return None


def downscaled(image_data):
    """The image Gemini receives: long side at most MAX_SIDE (Lanczos, aspect kept), as JPEG quality 85
    or PNG, whichever is smaller. Input is the canonical PNG; its digest and validation are unchanged."""
    try:
        with Image.open(io.BytesIO(image_data)) as source:
            image = source.convert('RGB')
        if max(image.size) > MAX_SIDE:
            image.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
        jpeg, png = io.BytesIO(), io.BytesIO()
        image.save(jpeg, format='JPEG', quality=JPEG_QUALITY, optimize=True)
        image.save(png, format='PNG', optimize=True)
    except Exception as exc:
        raise RecognitionUnavailable(cause='image_prepare_failed') from exc
    return (jpeg.getvalue(), 'image/jpeg') if len(jpeg.getvalue()) <= len(png.getvalue()) else (png.getvalue(), 'image/png')


def body(image_data, model_id, mime_type='image/png', sides=False):
    prompt, schema = asked(sides)
    generation = {'temperature': 0, 'candidateCount': 1, 'maxOutputTokens': 2048,
                  'responseMimeType': 'application/json', 'responseSchema': vertex_schema(schema)}
    thinking = thinking_config(model_id)
    if thinking:
        generation['thinkingConfig'] = thinking
    return {'contents': [{'role': 'user', 'parts': [
                {'inlineData': {'mimeType': mime_type, 'data': base64.b64encode(image_data).decode('ascii')}},
                {'text': prompt}]}],
            'generationConfig': generation}


def parse(raw):
    """The JSON object in the first candidate's text parts; anything else is a provider error."""
    try:
        response = json.loads(raw)
        candidate = response['candidates'][0]
        if candidate.get('finishReason') != 'STOP':
            raise ValueError('unfinished')
        text = ''.join(p['text'] for p in candidate['content']['parts'] if 'text' in p and not p.get('thought'))
        return json.loads(text)
    except (ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
        raise RecognitionUnavailable(cause='vertex_response_invalid') from exc


def attempt(url, data, timeout):
    try:
        token = http.access_token(timeout=min(timeout, 10))
    except Exception as exc:
        exc.mw_cause = 'vm_token_unavailable'
        raise
    request = urllib.request.Request(url, data=data, method='POST',
                                     headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
    with http.opener().open(request, timeout=timeout) as response:
        raw = response.read(RESPONSE_LIMIT + 1)
    if len(raw) > RESPONSE_LIMIT:
        raise RecognitionUnavailable(cause='vertex_response_too_large')
    return parse(raw)


def cause(exc, timed_out):
    """Internal failure class for the journal: status code or exception class, never a message."""
    if getattr(exc, 'mw_cause', None):
        return exc.mw_cause
    if isinstance(exc, urllib.error.HTTPError):
        return f'vertex_http_{exc.code}'
    if timed_out:
        return 'vertex_timeout'
    if isinstance(exc, urllib.error.URLError):
        return 'vertex_unreachable'
    return 'vertex_' + type(exc).__name__


def transient(exc):
    if isinstance(exc, urllib.error.HTTPError):
        return exc.code in TRANSIENT
    return isinstance(exc, (urllib.error.URLError, TimeoutError, socket.timeout, ConnectionError))


def extract(config, image_data, deadline=None, attempt_timeout=ATTEMPT_TIMEOUT, prepared_image=None, sides=False):
    # R142: only the Claude route's fallback passes the image it already prepared; every Gemini-only route downscales here.
    sent, mime_type = prepared_image or downscaled(image_data)
    url, data = endpoint(config), json.dumps(body(sent, model(config), mime_type, sides), separators=(',', ':')).encode()
    deadline = time.monotonic() + 2 * attempt_timeout if deadline is None else deadline
    for number in (1, 2):
        remaining = deadline - time.monotonic()
        try:
            return attempt(url, data, max(0.001, min(attempt_timeout, remaining)))
        except RecognitionUnavailable:
            raise
        except Exception as exc:
            if isinstance(exc, urllib.error.HTTPError):
                exc.close()
            timed_out = isinstance(exc, (TimeoutError, socket.timeout)) or isinstance(getattr(exc, 'reason', None), (TimeoutError, socket.timeout))
            retry = number == 1 and transient(exc) and deadline - time.monotonic() >= RETRY_MINIMUM + RETRY_PAUSE
            if not retry:
                raise RecognitionUnavailable('timeout' if timed_out else 'provider_error', cause(exc, timed_out)) from exc
            time.sleep(RETRY_PAUSE)
    raise RecognitionUnavailable()
