from my_reader.cleanup import clean


def test_drop_cap_split_from_its_word_in_the_first_paragraph_after_a_heading_is_rejoined():
    source = "# One\n\nI N HIS BOOK WAS GOOD.\n\n## Two\n\nT WYLA THARP WROTE IT.\n"
    expected = "# One\n\nIN HIS BOOK WAS GOOD.\n\n## Two\n\nTWYLA THARP WROTE IT.\n"
    assert clean(source) == expected


def test_a_paragraph_starting_i_am_that_is_not_first_after_a_heading_is_left_unchanged():
    source = "# One\n\nA first paragraph.\n\nI AM A NORMAL SENTENCE.\n"
    assert clean(source) == source


def test_a_heading_directly_followed_by_a_figure_caption_becomes_a_bold_paragraph():
    source = "## The Chart That Follows\n\nFIGURE 3: A diagram of the parts.\n\nA paragraph.\n"
    expected = "**The Chart That Follows**\n\nFIGURE 3: A diagram of the parts.\n\nA paragraph.\n"
    assert clean(source) == expected


def test_a_chapter_number_line_directly_before_a_heading_is_merged_into_it():
    source = "## 12\n## The Long Road\n\nText.\n\n13\n## Another Chapter\n\nMore text.\n"
    expected = "## 12. The Long Road\n\nText.\n\n## 13. Another Chapter\n\nMore text.\n"
    assert clean(source) == expected


def test_paragraphs_are_joined_when_the_first_lacks_terminal_punctuation_and_the_second_starts_lowercase():
    source = "The sentence stops mid-thought\n\nand picks up on the next page.\n"
    assert clean(source) == "The sentence stops mid-thought and picks up on the next page.\n"
    for kept in (
        "The sentence ends.\n\nand the next starts lowercase.\n",
        "The list follows:\n\nand it starts lowercase.\n",
        'He said "stop"\n\nand then left.\n',
    ):
        assert clean(kept) == kept


def test_headings_list_items_image_lines_and_block_quotes_are_never_joined_to_a_neighbour():
    cases = (
        "## A Heading\n\ncontinuation in lowercase.\n",
        "- A list item without punctuation\n\ncontinuation in lowercase.\n",
        "![A figure](images/fig-1.png)\n\ncaption in lowercase.\n",
        "> A quoted line without punctuation\n\ncontinuation in lowercase.\n",
    )
    for source in cases:
        assert clean(source) == source


def test_clean_is_idempotent():
    source = (
        "# One\n\nI N HIS BOOK WAS GOOD\n\n"
        "## The Chart\n\nFIGURE 1: Parts.\n\n"
        "## 12\n## The Road\n\nA sentence ends mid-thought\n\nand continues here.\n"
    )
    once = clean(source)
    assert clean(once) == once


def test_text_with_none_of_the_defects_is_returned_unchanged():
    source = (
        "# Title\n\n"
        "A normal paragraph with words in it.\n\n"
        "- A list item.\n\n"
        "> A quote.\n\n"
        "![A figure](images/fig-3.png)\n\n"
        "## 12. A Numbered Heading\n\n"
        "Another paragraph, also normal.\n"
    )
    assert clean(source) == source


def test_fenced_code_is_never_changed_or_joined_to_a_neighbour():
    md = "Some text\n\n```\nfirst line\n\nsecond line\n```\n\nand prose after\n"
    assert clean(md) == md


def test_only_a_level_two_heading_before_a_figure_caption_becomes_bold():
    md = "# Chapter One\n\nFIGURE 1: A diagram.\n"
    assert clean(md) == md


def test_trailing_whitespace_does_not_hide_terminal_punctuation():
    md = "The sentence ends. \n\nand the next starts lowercase.\n"
    assert clean(md) == md


def test_paragraphs_are_joined_with_exactly_one_space():
    md = "The sentence runs on  \n\ninto the next page.\n"
    assert clean(md) == "The sentence runs on into the next page.\n"


def test_a_heading_ends_its_block_without_a_blank_line_after_it():
    md = "# One\nA first paragraph.\n\nI AM A NORMAL SENTENCE.\n"
    assert clean(md) == md


def test_a_drop_cap_is_rejoined_when_the_heading_has_no_blank_line_after_it():
    assert clean("## Start\nI N HIS BOOK the story begins.\n") == (
        "## Start\nIN HIS BOOK the story begins.\n"
    )
