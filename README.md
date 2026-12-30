# MooD : Markdown oriented-object Design

Ce projet a pour but de proposer une avancée vers le web3 en apportant de la structure et de la modularité, dans l'ère d'un web basé sur l'IA et la sémantique. Un élément essentiel de ce projet est l'autonomie de l'utilisateur, depuis la gouvernance de ses données (local-first) jusqu'à sa capacité à choisir et utiliser ses propres modèle d'intelligence artificielle.

## Arborescence et graphe

Le but est de créer un système de représentation des connaissances où ce qui est le plus haut dans l'arbre représente ce qu'il y a de plus global (sémantiquement) et ce qui est au bas de l'arbre ce qui représente les informations les plus détaillées. Tout noeud parent est une description des noeuds enfants. Ainsi la lecture est rendue intuitive pour l'humain, qui se retrouve face à une hiérarchie d'information où il peut plonger dedans pour en comprendre des détails de plus en plus précis. Il s'agit de la même performance pour l'IA qui arrivera aussi à retrouver l'information qu'elle recherche, par recherche dichotomique dans cet arbre.

Il s'agit non seulement d'un arbre, mais aussi d'un graphe. Au-delà de cette forme hiérarchique imposée, il est possible de relier des noeuds entre eux d'un bout à l'autre de l'arbre. 

Ainsi, nous pouvons parler d'arborescence explicite et de graphe implicite.

### Tout est une discussion

Chaque noeud possède un input où y laisser un prompt ou demander un action (à chaque fois que l'utilisateur isncrit un '/', cela le ramène à toutes les méthodes/actions du noeud courant ; nous expliquons ce que sont les méthodes par la suite).

## Technologie

### Object-oriented Markdown

- Usage du markdown et extension de ce format vers la programmation orientée objet : "object-oriented markdown" (oom ; WebOOM ; MooD (Markdown oriented-object Design ; 2 'o' entre les lettre md) ... ?)
- l'équivalent de la classe Object
    - ce serait l'objet le plus simple décrivant toutes les méthodes à disposition pour n'importe quel noeud de l'arbre (class Node ?) :
        - ces méthodes pourraient être programmatique ou une requête à une IA
        - liste des méthoses de l'objet Node :
            - /infer_category
            - /move
            - /find_title
            - /describe
            - /find_sources
            - /find_contradictions
            - ...

### Git

Tout la hiérarchie décrite devient une hiérarchie de fichiers markdown décrite au sein d'un répertoire git. Ainsi, le versionning est proposé à travers toutes les modifications apportées. Nous décrivons plus tard, à quoi doit ressembler cette hiérarchie en comparaison d'un arbre que nous pourrions décrire.

## Exemples

### Noeud Node

``` {mermaid}
classDiagram
    class Node{
        String title
        String content
        float[] embedding
        Style style
        Node[] relative_nodes
        date created_at
        date modified_at

        infer_category()
        move()
        infer_title()
        infer_description()
        find_references()
        find_contradictions()
    }
```

### Noeud Reference

``` {mermaid}
classDiagram
    Node <|-- Reference
    class Reference <<Abstract>> {
        build_transcription()
        make_tree_index()
    }

    Reference <|-- Article
    Reference <|-- Book
    Reference <|-- Website
    Reference <|-- Video
    Reference <|-- Audio
    Reference <|-- OtherSource
```

### Noeud Auteur

#### Description de la hiérarchie objet

``` {mermaid}
classDiagram
    Node <|-- Author
    Node <|-- Bibliography
    Bibliography *-- Reference

    class Author{
        String firstname
        String lastname
        String affiliation
    }

    Author --> Bibliography
```

#### Projection dans les fichiers Markdown du répertoire git

- index.md (markdown de l'auteur avec, dans son yaml et son contenu markdown, tous les attributs décrits précédemment)
    - _attributs (pour les attributs un peu lourd, on peut les localiser ici)
        - embedding.json
    - bibliography
        - index.md (description de la bibliographie)
        - _attributs (pour les attributs un peu lourd, on peut les localiser ici)
            - embedding.json
        - ref1
            - index.md (description de la première référence, de son typage, de ses attributs...)
            - _attributs (pour les attributs un peu lourd, on peut les localiser ici)
                - embedding.json
        - ref2
        - refX
    

### Conférence

Ici, nous allons utiliser un principe de modularité, qui nous permettra de rassembler différents sous-noeuds pour un ensemble :

``` {mermaid}
classDiagram

    Conference *-- Cycle
    Cycle  *-- Presentation
    Presentation --> Video
    Cycle *-- Discussion
    Discussion --> Audio
    Conference *-- Participant
    Conference *-- Proceeding
    Proceeding *-- Cycle
    Proceeding --> Book
    Participant --> Author
    Author *-- Bibliography
    Bibliography *-- Reference
    Reference <|-- Article
    Reference <|-- Book
    Reference <|-- Website
    Reference <|-- Video
    Reference <|-- Audio
    Reference <|-- OtherSource
    Cycle *-- Article
    Discussion *-- Participant
    Presentation *-- Participant
```

## Modularité

Un site/git implémentant un auteur peut être appelé par un autre implémentant une conférence et utilisant les informations de l'auteur. Une duplication des informations est faite, mais un lien source est donné pour ces données extérieurs. Aussi, à chaque compilation, il faut vérifier si les données ont changées : dans quel cas, il faut proposer à l'utilisateur de mettre à jour ces noeuds de données.