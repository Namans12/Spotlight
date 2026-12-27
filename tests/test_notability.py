from lib_py.notability import assign_ranks, film_is_notable, new_show_is_notable, season_is_notable

NETWORKS = {'Netflix', 'JioHotstar'}


def film(**over):
    return {'popularity': 5, 'language': 'hi', 'poster': True, 'company': True, 'imdb': False, 'trailer': False,
            'cast': ['Lead'], 'month_rank': 1, 'language_rank': 1, **over}


def show(**over):
    return {'popularity': 5, 'vote_count': 0, 'language': 'en', 'genre_ids': [18], 'poster': True, 'networks': ['Netflix'],
            'listed_in_india': [], 'month_rank': 1, 'language_rank': 1, **over}


def test_ranks_follow_popularity_overall_and_within_a_language():
    items = [{'popularity': 1, 'language': 'hi'}, {'popularity': 9, 'language': 'en'}, {'popularity': 4, 'language': 'hi'}]
    assign_ranks(items)
    assert [(i['month_rank'], i['language_rank']) for i in items] == [(3, 2), (1, 1), (2, 1)]


def test_a_film_needs_to_look_like_a_real_production():
    assert film_is_notable(film())
    assert not film_is_notable(film(poster=False))
    assert not film_is_notable(film(cast=[]))
    assert not film_is_notable(film(company=False))
    assert film_is_notable(film(company=False, trailer=True))


def test_a_small_language_still_gets_its_leading_films():
    assert film_is_notable(film(month_rank=60, language='mr', language_rank=3))
    assert not film_is_notable(film(month_rank=60, language='mr', language_rank=4))
    assert not film_is_notable(film(month_rank=60, language='fr', language_rank=1))


def test_an_indian_title_almost_nobody_has_looked_up_does_not_lead():
    assert film_is_notable(film(month_rank=60, language='mr', popularity=2))
    assert not film_is_notable(film(month_rank=60, language='mr', popularity=1.9))
    assert new_show_is_notable(show(month_rank=40, language='ta', popularity=3), NETWORKS)
    assert not new_show_is_notable(show(month_rank=40, language='ta', popularity=2.9), NETWORKS)
    assert season_is_notable(show(language='hi', popularity=3), NETWORKS)
    assert not season_is_notable(show(language='hi', popularity=1), NETWORKS)


def test_a_new_show_needs_somewhere_to_be_watched():
    assert new_show_is_notable(show(), NETWORKS)
    assert not new_show_is_notable(show(networks=['Local Channel']), NETWORKS)
    assert new_show_is_notable(show(networks=['Local Channel'], listed_in_india=['JioHotstar']), NETWORKS)
    assert not new_show_is_notable(show(month_rank=40), NETWORKS)
    assert new_show_is_notable(show(month_rank=40, language='ta'), NETWORKS)
    for genre in (10763, 10764, 10766, 10767, 10762):
        assert not new_show_is_notable(show(genre_ids=[genre]), NETWORKS)


def test_a_season_is_judged_on_the_audience_it_already_has():
    assert season_is_notable(show(vote_count=200), NETWORKS)
    assert not season_is_notable(show(vote_count=199), NETWORKS)
    assert not season_is_notable(show(vote_count=5000, networks=['Local Channel']), NETWORKS)
    assert season_is_notable(show(vote_count=10, language='hi', networks=['Local Channel']), NETWORKS)
    assert season_is_notable(show(vote_count=900, genre_ids=[10764]), NETWORKS)
    assert not season_is_notable(show(vote_count=900, genre_ids=[10767]), NETWORKS)
