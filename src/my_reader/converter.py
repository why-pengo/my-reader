"""The Docling conversion step, isolated so the API image never needs Docling.

Docling and torch are imported inside :func:`convert`, so the API image and
`make check` never need them: this module imports cleanly with neither installed.
"""

from pathlib import Path


def convert(source: Path, images_dir: Path) -> str:
    """Convert the PDF at *source* to markdown.

    Each picture Docling extracts is written as a PNG into *images_dir*, and the
    returned markdown links to them with relative URIs of the form
    ``images/<name>.png``.
    """
    # Imported here, not at module level: Docling pulls in torch, which belongs
    # only in the worker image (see Dockerfile.worker), never in the API image
    # or the test environment.
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption
    from docling_core.types.doc import ImageRefMode

    options = PdfPipelineOptions()
    options.do_ocr = False
    options.images_scale = 2.0
    options.generate_picture_images = True
    converter = DocumentConverter(
        format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)}
    )
    document = converter.convert(source).document
    return document.export_to_markdown(
        image_mode=ImageRefMode.REFERENCED,
        image_dir=images_dir,
        image_uri_prefix="images/",
    )
