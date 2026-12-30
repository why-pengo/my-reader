"""The Docling conversion step, isolated so the API image never needs Docling.

Docling and torch are imported inside the functions here, so the API image and
`make check` never need them: this module imports cleanly with neither installed.
"""

import functools
from pathlib import Path

from my_reader.dashes import dash_pairs, restore_dashes
from my_reader.layout import install


@functools.cache
def _build_converter():
    """Build the DocumentConverter once; initializing the model pipelines is
    the expensive part, and the converter caches them per instance."""
    # Imported here, not at module level: Docling pulls in torch, which belongs
    # only in the worker image (see Dockerfile.worker), never in the API image
    # or the test environment.
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption

    # my-reader#75: Docling sometimes gives a paragraph's last line to the wrong
    # box; install() wraps its line-assignment step with our ownership repair.
    install()

    options = PdfPipelineOptions()
    options.do_ocr = False
    options.images_scale = 2.0
    options.generate_picture_images = True
    return DocumentConverter(
        format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)}
    )


def pdf_text(source: Path) -> str:
    """Return the PDF's text with the em dashes intact.

    pypdfium2 reads the text layer directly and keeps every U+2014, so it is the
    reference for which word pairs had an em dash between them. Imported here,
    inside the function, the same way Docling is, so the API image and
    `make check` never need it.
    """
    import pypdfium2 as pdfium

    document = pdfium.PdfDocument(str(source))
    try:
        return "\n".join(page.get_textpage().get_text_bounded() for page in document)
    finally:
        document.close()


def convert(source: Path, images_dir: Path) -> str:
    """Convert the PDF at *source* to markdown, with the em dashes restored.

    Each picture Docling extracts is written as a PNG into *images_dir*, and the
    returned markdown links to them with relative URIs of the form
    ``images/<name>.png``. docling-parse turns em dashes into hyphens or drops
    them when it joins lines, so the markdown is post-processed against the PDF
    text (read with pypdfium2) to put every em dash back.
    """
    from docling_core.types.doc import ImageRefMode

    document = _build_converter().convert(source).document
    markdown = document.export_to_markdown(
        image_mode=ImageRefMode.REFERENCED,
        image_dir=images_dir,
        image_uri_prefix="images/",
    )
    text = pdf_text(source)
    return restore_dashes(markdown, dash_pairs(text), text)[0]
