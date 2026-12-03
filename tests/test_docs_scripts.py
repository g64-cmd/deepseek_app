import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / (name + '.py'))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


sync = module('sync_deepseek_docs')
verify = module('verify_deepseek_docs')


class DocumentationSafetyTests(unittest.TestCase):
    def test_redirect_is_rejected_before_request_creation(self):
        handler = sync.OfficialRedirectHandler()
        request = sync.urllib.request.Request(sync.HOST)
        for url in ['http://api-docs.deepseek.com/', 'https://127.0.0.1/', 'https://example.com/']:
            with self.assertRaises(ValueError):
                handler.redirect_request(request, None, 302, 'redirect', {}, url)

    def test_response_size_is_bounded_without_content_length(self):
        class Response(io.BytesIO):
            url = sync.HOST
            headers = {}
            status = 200
        class Opener:
            def open(self, *_args, **_kwargs):
                return Response(b'x' * 20)
        with patch.object(sync, 'MAX_RESPONSE_BYTES', 10), patch.object(sync.urllib.request, 'build_opener', return_value=Opener()) as opener, patch.object(sync.time, 'sleep') as sleep:
            with self.assertRaisesRegex(ValueError, 'size limit'):
                sync.fetch(sync.HOST)
            self.assertEqual(opener.call_count, 1)
            sleep.assert_not_called()

    def test_redirect_refusal_is_not_retried(self):
        with patch.object(sync.urllib.request, 'build_opener') as opener, patch.object(sync.time, 'sleep') as sleep:
            opener.return_value.open.side_effect = ValueError('blocked redirect')
            with self.assertRaisesRegex(ValueError, 'blocked redirect'):
                sync.fetch(sync.HOST)
            self.assertEqual(opener.call_count, 1)
            sleep.assert_not_called()

    def test_invalid_content_length_uses_actual_byte_limit(self):
        class Response(io.BytesIO):
            url = sync.HOST
            headers = {'Content-Length': 'invalid'}
            status = 200
        with patch.object(sync.urllib.request, 'build_opener') as opener:
            opener.return_value.open.return_value = Response(b'ok')
            body, metadata = sync.fetch(sync.HOST)
        self.assertEqual(body, b'ok')
        self.assertEqual(metadata['bytes'], 2)

    def test_leading_whitespace_title(self):
        html = b'<link rel="canonical" href="https://api-docs.deepseek.com/api/test"><a class="doc-markdown-link" href="/test.md">md</a>'
        metadata = {'sha256': 'fixture', 'response_url': sync.HOST}
        with patch.object(sync, 'fetch', side_effect=[(html, metadata), (b'\n\n# Test title\n', metadata)]):
            entry, _, _ = sync.archive_page(sync.HOST + '/api/test')
        self.assertEqual(entry['title'], 'Test title')

    def test_missing_and_unsafe_manifest_entries_fail_without_reading_them(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            manifest = {'inventories': [{'path': '../escape.xml', 'sha256': 'bad'}], 'assets': [],
                'pages': [{'path': 'missing.md', 'source_path': '../outside.md', 'sha256': 'bad', 'local_sha256': 'bad', 'url': sync.HOST, 'locale': 'en'}],
                'page_count': 1, 'sitemap_pages': 0, 'failures': [], 'missing_sitemap_pages': [],
                'unresolved_official_links': [], 'external_image_references': []}
            (root / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
            output = io.StringIO()
            with patch.object(sys, 'argv', ['verify', str(root)]), patch('sys.stdout', output):
                with self.assertRaises(SystemExit) as error:
                    verify.main()
            self.assertEqual(error.exception.code, 1)
            self.assertTrue(json.loads(output.getvalue())['errors'])


if __name__ == '__main__':
    unittest.main()
