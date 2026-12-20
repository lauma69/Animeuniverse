package com.example.model

enum class ExploreSection(val id: String, val label: String) {
    CATALOG("catalog", "Catalog"),
    NEWS("news", "News"),
    SEASONAL("seasonal", "Seasonal"),
    UPCOMING("upcoming", "Upcoming"),
    SEQUELS("sequels", "Sequels"),
    MOVIES("movies", "Movies"),
    DUB_EXPLORER("dub_explorer", "Dub Explorer")
}

enum class ExploreSortMode(val id: String, val label: String) {
    RELEASE_DATE("release_date", "Release Date"),
    POPULARITY("popularity", "Popularity"),
    LATEST_ANNOUNCEMENT("announcement", "Latest")
}

enum class DubLanguage(val id: String, val label: String, val aniListVaLang: String?) {
    ALL("all", "All Languages", null),
    HINDI("hindi", "Hindi", null),
    ENGLISH("english", "English", "ENGLISH"),
    JAPANESE("japanese", "Japanese", "JAPANESE"),
    TAMIL("tamil", "Tamil", null),
    TELUGU("telugu", "Telugu", null),
    MALAYALAM("malayalam", "Malayalam", null),
    OTHER("other", "Other", null)
}

enum class DubReleaseStatus(val id: String, val label: String) {
    ALL("all", "All"),
    CONFIRMED("confirmed", "Confirmed"),
    UPCOMING("upcoming", "Upcoming"),
    RELEASED("released", "Released"),
    DELAYED("delayed", "Delayed"),
    DATE_TBA("date_tba", "Date TBA"),
    RUMOURED("rumoured", "Rumoured")
}

data class ExploreRelatedMedia(
    val id: Int,
    val title: String,
    val relationType: String,
    val format: String? = null
)

data class ExploreStreamingLink(
    val site: String,
    val url: String
)

data class ExploreAnimeEntry(
    val id: Int,
    val title: String,
    val titleRomaji: String? = null,
    val coverImage: String = "",
    val bannerImage: String? = null,
    val synopsis: String = "",
    val format: String = "TV",
    val status: String = "NOT_YET_RELEASED", // RELEASING, FINISHED, NOT_YET_RELEASED, HIATUS, CANCELLED
    val season: String? = null,
    val seasonYear: Int? = null,
    val releaseDateLabel: String = "Date TBA",
    val releaseSortKey: Long = Long.MAX_VALUE,
    val episodes: Int? = null,
    val genres: List<String> = emptyList(),
    val studio: String? = null,
    val popularity: Int = 0,
    val averageScore: Int? = null,
    val isAdult: Boolean = false,
    val isConfirmedSequel: Boolean = false,
    val prequelTitle: String? = null,
    val relatedMedia: List<ExploreRelatedMedia> = emptyList(),
    val streamingLinks: List<ExploreStreamingLink> = emptyList(),
    val confirmedAudioLanguages: List<String> = emptyList(),
    val confirmedSubtitleLanguages: List<String> = emptyList(),
    val officialSourceName: String = "AniList",
    val officialSourceUrl: String = "",
    val lastUpdatedLabel: String = ""
)

data class ExploreNewsArticle(
    val id: String,
    val headline: String,
    val summary: String,
    val coverImage: String? = null,
    val publishedAtLabel: String,
    val publishedSortKey: Long = 0L,
    val sourceName: String,
    val sourceUrl: String,
    val categoryTag: String = "News", // Official, Industry, Dub, Rumoured, Movie, Sequel
    val isRumoured: Boolean = false
)

data class ExploreDubEntry(
    val id: String,
    val animeId: Int? = null,
    val title: String,
    val coverImage: String = "",
    val format: String = "TV",
    val genres: List<String> = emptyList(),
    val language: DubLanguage,
    val languageLabel: String,
    val releaseDateLabel: String = "Date TBA",
    val releaseYear: Int? = null,
    val releaseStatus: DubReleaseStatus,
    val streamingPlatform: String? = null,
    val sourceName: String,
    val sourceUrl: String,
    val publishedAtLabel: String = "",
    val lastUpdatedLabel: String = "",
    val isRumoured: Boolean = false,
    val note: String? = null
)

data class ExploreHubSnapshot(
    val news: List<ExploreNewsArticle> = emptyList(),
    val seasonal: List<ExploreAnimeEntry> = emptyList(),
    val upcoming: List<ExploreAnimeEntry> = emptyList(),
    val sequels: List<ExploreAnimeEntry> = emptyList(),
    val movies: List<ExploreAnimeEntry> = emptyList(),
    val dubs: List<ExploreDubEntry> = emptyList(),
    val lastUpdatedEpochMs: Long = 0L,
    val seasonalKey: String = ""
)
